// Keyword vocabulary mirrored from freelance-assitant-ai/skill_extractor.py's
// KNOWN_SKILLS list, so trending stats use the same skill vocabulary the
// matcher already scores resumes against (Skills.jsx's "missing skills").
const KNOWN_SKILLS = [
  'javascript', 'react', 'tailwind css', 'html', 'css',
  'typescript', 'vue.js', 'vue', 'angular', 'next.js', 'svelte',
  'node.js', 'node', 'express.js', 'express', 'python', 'fastapi',
  'django', 'flask', 'rest apis', 'graphql', 'php', 'java', 'c#', '.net',
  'ruby on rails', 'spring boot', 'nodejs',
  'sql server', 'postgresql', 'mongodb', 'mysql', 'redis',
  'firebase', 'sqlite', 'oracle',
  'docker', 'git', 'aws', 'azure', 'gcp', 'ci/cd',
  'kubernetes', 'jenkins', 'linux', 'nginx',
  'machine learning', 'nlp', 'openai api', 'openai', 'spacy',
  'tensorflow', 'pytorch', 'scikit-learn', 'pandas', 'numpy',
  'data analysis', 'deep learning', 'langchain', 'huggingface',
  'figma', 'rest', 'api', 'agile', 'scrum', 'jira',
  'winforms', 'vb.net', 'mern/react', 'react native', 'react.js', 'reactjs',
  'flutter', 'dart', 'swift', 'kotlin',
  'android development', 'ios development', 'mobile development',
  'cross-platform development', 'xamarin', 'ionic', 'azure services',
  'cloud computing', 'serverless architecture', 'microservices', 'graphql api',
  'restful api',
];

// Folds obvious spelling/notation variants of the same technology into one
// canonical key so trending counts aren't split across near-duplicates
// (e.g. "node", "node.js", "nodejs" all landing under one "Node.js" card).
const CANONICAL = {
  'node':          { key: 'node',    label: 'Node.js' },
  'node.js':       { key: 'node',    label: 'Node.js' },
  'nodejs':        { key: 'node',    label: 'Node.js' },
  'react':         { key: 'react',   label: 'React' },
  'react.js':      { key: 'react',   label: 'React' },
  'reactjs':       { key: 'react',   label: 'React' },
  'vue':           { key: 'vue',     label: 'Vue.js' },
  'vue.js':        { key: 'vue',     label: 'Vue.js' },
  'openai':        { key: 'openai',  label: 'OpenAI API' },
  'openai api':    { key: 'openai',  label: 'OpenAI API' },
  'express':       { key: 'express', label: 'Express.js' },
  'express.js':    { key: 'express', label: 'Express.js' },
  'rest':          { key: 'rest',    label: 'REST APIs' },
  'rest apis':     { key: 'rest',    label: 'REST APIs' },
  'restful api':   { key: 'rest',    label: 'REST APIs' },
};

const canonicalize = (skill) => CANONICAL[skill] || {
  key:   skill,
  label: skill.replace(/\b\w/g, c => c.toUpperCase()),
};

const KEYWORD_PATTERNS = KNOWN_SKILLS.map(skill => ({
  skill,
  regex: new RegExp(`\\b${skill.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'),
}));

// Plain keyword pass (no NLP) — good enough for aggregate trend stats and
// keeps this dependency-free in Node rather than round-tripping to FastAPI.
const extractSkills = (text) => {
  if (!text) return [];
  const found = new Set();
  for (const { skill, regex } of KEYWORD_PATTERNS) {
    if (regex.test(text)) found.add(canonicalize(skill).key);
  }
  return [...found];
};

module.exports = { KNOWN_SKILLS, canonicalize, extractSkills };
