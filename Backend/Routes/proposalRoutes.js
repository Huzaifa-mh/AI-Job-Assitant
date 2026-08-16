const express = require('express');
const router  = express.Router();
const {
  generateProposal,
  saveProposal,
  getMyProposals,
  updateProposalStatus,
  deleteProposal,
} = require('../Controller/proposalController');
const { protect } = require('../Middleware/authMiddleware');

router.post('/generate',    protect, generateProposal);
router.post('/',            protect, saveProposal);
router.get('/',             protect, getMyProposals);
router.patch('/:id/status', protect, updateProposalStatus);
router.delete('/:id',       protect, deleteProposal);

module.exports = router;
