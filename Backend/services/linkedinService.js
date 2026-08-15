const axios = require('axios');
require('dotenv').config();

// Splits a comma-separated user input into a clean array — used for both the
// multi-keyword Search Query field and the multi-value Country field.
const parseList = (value) => (value || '')
  .split(',')
  .map((v) => v.trim())
  .filter(Boolean);

// JSearch accepts these tokens as-is for `date_posted`; kept as an explicit allowlist
// so unrecognized/garbage input from the client can't reach the upstream API unchecked.
const DATE_POSTED_VALUES = new Set(['today', '3days', 'week', 'month', 'all']);
const normalizeDatePosted = (value) => (DATE_POSTED_VALUES.has(value) ? value : 'all');

// Rolling windows (ms) used to double-check job_posted_at_datetime_utc after the fact —
// JSearch's own date_posted filter is occasionally loose, so this is a hard backstop.
const DATE_POSTED_WINDOW_MS = {
  today: 24 * 60 * 60 * 1000,
  '3days': 3 * 24 * 60 * 60 * 1000,
  week: 7 * 24 * 60 * 60 * 1000,
  month: 30 * 24 * 60 * 60 * 1000,
};

// Discards jobs posted outside the requested window instead of trusting JSearch's own
// date_posted param alone. A job with no parseable posted-at timestamp is kept rather
// than discarded — there's no evidence it's stale, only that JSearch didn't report it.
const isWithinDatePostedWindow = (job, date_posted) => {
  const windowMs = DATE_POSTED_WINDOW_MS[date_posted];
  if (!windowMs) return true; // 'all' (or unrecognized) — no window to enforce

  if (!job.posted_at) return true;
  const postedTime = new Date(job.posted_at).getTime();
  if (Number.isNaN(postedTime)) return true;

  return (Date.now() - postedTime) <= windowMs;
};

// JSearch's job_employment_type comes back hyphenated/title-cased ("Full-time",
// "Part-time") while the employment_types request param — and this app's own enum —
// use the unhyphenated upper-case form ("FULLTIME", "PARTTIME"). Stripping everything
// but letters before comparing means "Full-time" and "FULLTIME" correctly match.
const normalizeEmploymentTypeToken = (value) => String(value || '').toUpperCase().replace(/[^A-Z]/g, '');

// Discards jobs whose job_employment_type doesn't match what was actually requested —
// JSearch's own employment_types filter has been observed to let mismatched listings
// through. A job with no employment_type at all is kept (nothing to contradict the
// request), but any job reporting a *different* type than requested is dropped.
const strictlyMatchesEmploymentType = (job, employment_types) => {
  if (!employment_types) return true;
  if (!job.employment_type) return true;
  return normalizeEmploymentTypeToken(job.employment_type) === normalizeEmploymentTypeToken(employment_types);
};

const fetchLinkedInJobs = async (query, country = 'Pakistan', date_posted = 'week', employment_types = 'FULLTIME', num_pages = 1) => {
  const options = {
    method: 'GET',
    url: 'https://jsearch.p.rapidapi.com/search-v2',
    params: {
      query,
      country,
      date_posted: normalizeDatePosted(date_posted),
      employment_types,
      num_pages: String(num_pages),
    },
    headers: {
      'x-rapidapi-host': process.env.RAPIDAPI_HOST,
      'x-rapidapi-key':  process.env.RAPIDAPI_KEY,
    },
  };

  const response = await axios.request(options);

  // RapidAPI returns different shapes — normalize it
  const raw = response.data;
  const jobs = raw?.data?.jobs || [];

  return jobs.map(job => ({
    job_id:           job.job_id || null,
    title:            job.title        || job.job_title        || 'N/A',
    company:          job.company      || job.employer_name    || 'N/A',
    location:         job.location     || job.job_city         || job.job_country     || 'Remote',
    description:      job.description  || job.job_description  || job.description_text || 'No description provided.',
    job_url:          job.job_url      || job.apply_url        || job.job_apply_link || '',
    source:            job.job_publisher || 'unknown',
    company_logo:      job.employer_logo || null,
    employment_type:   job.job_employment_type || null,
    salary:            formatSalary(job),
    posted_at:         job.job_posted_at_datetime_utc || null,
  }));
};

// JSearch returns salary as separate min/max/currency/period fields — format into a display string if present
const formatSalary = (job) => {
  const min = job.job_min_salary ?? job.job_salary_min;
  const max = job.job_max_salary ?? job.job_salary_max;
  const currency = job.job_salary_currency || '';
  const period = job.job_salary_period ? `/${job.job_salary_period.toLowerCase()}` : '';

  if (!min && !max) return null;
  if (min && max) return `${currency} ${min}-${max}${period}`.trim();
  return `${currency} ${min || max}${period}`.trim();
};

// Fans a single fetch request out across every keyword x country combination — JSearch
// has no native multi-keyword/multi-country query syntax, so "developer, .net" x
// "Pakistan, USA" becomes 4 separate queries ("developer in Pakistan", "developer in
// USA", ".net in Pakistan", ".net in USA"). Results are merged, deduplicated (job_id
// first, falling back to title+company since JSearch can assign different ids to what
// is effectively the same listing across different queries), and passed through the
// strict date/employment-type backstops before being returned to the caller.
const fetchLinkedInJobsBulk = async (queryInput, countryInput, date_posted = 'week', employment_types = 'FULLTIME', num_pages = 1) => {
  const keywords  = parseList(queryInput);
  const countries = parseList(countryInput);

  const effectiveKeywords  = keywords.length  > 0 ? keywords  : ['developer jobs'];
  const effectiveCountries = countries.length > 0 ? countries : ['Pakistan'];
  const normalizedDatePosted = normalizeDatePosted(date_posted);

  const seen = new Set();
  const merged = [];

  for (const keyword of effectiveKeywords) {
    for (const country of effectiveCountries) {
      const pairQuery = `${keyword} in ${country}`;

      let jobs;
      try {
        jobs = await fetchLinkedInJobs(pairQuery, country, normalizedDatePosted, employment_types, num_pages);
      } catch (error) {
        // One failing keyword/country pair (e.g. a transient RapidAPI rate limit) must
        // not abort the whole multi-query fetch — log and keep collecting the rest.
        console.error(`[linkedin] Fetch failed for "${pairQuery}":`, error.response?.status || error.message);
        continue;
      }

      for (const job of jobs) {
        if (!isWithinDatePostedWindow(job, normalizedDatePosted)) continue;
        if (!strictlyMatchesEmploymentType(job, employment_types)) continue;

        const dedupeKey = job.job_id
          ? `id:${job.job_id}`
          : `tc:${job.title.toLowerCase()}|${job.company.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;

        seen.add(dedupeKey);
        merged.push(job);
      }
    }
  }

  return merged;
};

module.exports = { fetchLinkedInJobs, fetchLinkedInJobsBulk };
