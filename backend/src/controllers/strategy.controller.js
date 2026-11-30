const { handleQuery } = require('../services/investigation.service');

const StrategyController = { query: (req, res) => handleQuery('strategy', req, res) };

module.exports = { StrategyController };
