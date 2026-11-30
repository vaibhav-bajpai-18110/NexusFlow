const Rule = require("../models/Rule");
async function createRule(ruleData) {
  try {
    return await Rule.create(ruleData);
  } catch (error) {
    if (error.code === 11000) {
      const duplicateError = new Error("Rule ID already exists");
      duplicateError.statusCode = 409;
      throw duplicateError;
    }
    throw error;
  }
}
async function getRuleById(ruleId) {
  return Rule.findOne({ ruleId: ruleId.trim().toUpperCase() });
}
async function getAllRules(filters = {}) {
  return Rule.find(filters).sort({ createdAt: -1 });
}
module.exports = {
  createRule,
  getRuleById,
  getAllRules
};
