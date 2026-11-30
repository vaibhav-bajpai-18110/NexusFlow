const mongoose = require("mongoose");
const evaluationHistorySchema = new mongoose.Schema(
  {
    ruleId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true,
      maxlength: 50
    },
    ruleName: {
      type: String,
      trim: true,
      default: ""
    },
    deviceId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    telemetryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Telemetry",
      default: null
    },
    metric: {
      type: String,
      required: true,
      trim: true
    },
    value: {
      type: Number,
      required: true,
      validate: Number.isFinite
    },
    operator: {
      type: String,
      required: true,
      enum: [">", ">=", "<", "<=", "==", "!=", "===", "=", "eq", "!==", "ne"]
    },
    threshold: {
      type: Number,
      required: true,
      validate: Number.isFinite
    },
    matched: {
      type: Boolean,
      required: true
    },
    triggered: {
      type: Boolean,
      default: false
    },
    action: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    reason: {
      type: String,
      default: ""
    },
    telemetryTimestamp: {
      type: Date,
      default: null
    },
    evaluatedAt: {
      type: Date,
      required: true,
      default: Date.now
    }
  },
  {
    timestamps: true,
    collection: "evaluation_history"
  }
);
evaluationHistorySchema.index({ deviceId: 1, evaluatedAt: -1 });
evaluationHistorySchema.index({ ruleId: 1, evaluatedAt: -1 });
evaluationHistorySchema.index({ deviceId: 1, ruleId: 1, evaluatedAt: -1 });
module.exports =
  mongoose.models.EvaluationHistory ||
  mongoose.model("EvaluationHistory", evaluationHistorySchema);
