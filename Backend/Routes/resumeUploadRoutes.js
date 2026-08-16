const express = require('express');
const router = express.Router();
const upload = require('../Middleware/resumeUploadMiddleware');
const { protect } = require('../Middleware/authMiddleware');
const {
    uploadResume,
    getResumeStatus,
    getMyResumes,
    activateResume,
    deleteResume,
    addSkillToResume,
    getResumeFile,
    getResumeDetail,
    tailorResume,
} = require('../Controller/resumeUploadController');

router.post('/upload', protect, upload.single('resume'), uploadResume);
router.post('/tailor', protect, tailorResume);
router.get('/', protect, getMyResumes);
router.get('/my', protect, getMyResumes);
router.get('/status/:resume_id', protect, getResumeStatus);
router.get('/:id/file', protect, getResumeFile);
router.get('/:id', protect, getResumeDetail);
router.patch('/:id/activate', protect, activateResume);
router.patch('/:id/skills', protect, addSkillToResume);
router.delete('/:id', protect, deleteResume);

module.exports = router;