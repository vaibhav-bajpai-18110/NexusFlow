const mongoose = require("mongoose");
const ruleSchema = new mongoose.Schema(
  {
    ruleId: {
      type: String,
      required: [true, "ruleId is required"],
      unique: true,
      trim: true,
      uppercase: true,
      minlength: 2,
      maxlength: 50
    },
    name: {
      type: String,
      required: [true, "Rule name is required"],
      trim: true,
      minlength: 2,
      maxlength: 100
    },
    description: {
      type: String,
      default: "",
      trim: true,
      maxlength: 500
    },
    deviceId: {
      type: String,
      required: true,
      trim: true,
      uppercase: true
    },
    metric: {
      type: String,
      required: true,
      trim: true
    },
    condition: {
      operator: {
        type: String,
        required: true,
        enum: [">", ">=", "<", "<=", "==", "!="]
      },
      threshold: {
        type: Number,
        required: true
      },
      window: {
        type: {
          type: String,
          default: "none"
        },
        size: {
          type: Number,
          default: 1
        }
      }
    },
    action: {
      type: {
        type: String,
        enum: ["alert", "notification", "webhook"],
        default: "alert"
      },
      severity: {
        type: String,
        enum: ["critical", "warning", "info"],
        default: "warning"
      },
      message: {
        type: String,
        default: ""
      }
    },
    status: {
      type: String,
      enum: ["active", "disabled"],
      default: "active"
    },
    enabled: {
      type: Boolean,
      default: true
    },
    lastTriggeredAt: {
      type: Date,
      default: null
    }
  },
  {
    timestamps: true,
    collection: "rules"
  }
);
module.exports =
  mongoose.models.Rule || mongoose.model("Rule", ruleSchema);
