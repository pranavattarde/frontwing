const { handleQuery } = require('../services/investigation.service');

const EngineerController = { query: (req, res) => handleQuery('engineer', req, res) };

module.exports = { EngineerController };
