import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import dotenv from "dotenv";
import studentRoutes from "./routes/students.js";
import aiRoutes from "./routes/ai.js";
import authRoutes from "./routes/auth.js";
import ExcelData from "./models/ExcelData.js";

dotenv.config();
const app = express();

// Middleware
app.use(
  cors({
    origin: [
      "http://localhost:3000",                 // React default port
      "http://localhost:3002",                 // For local testing
      "https://learningai.alnada.eprime.app"   // ✅ Your deployed frontend
    ],
    credentials: true,
  })
);

app.use(express.json());


// MongoDB connection
mongoose.connect(process.env.MONGO_URI)
  .then(async () => {
    console.log("✅ MongoDB connected");
    // Initialize Excel data on startup
    try {
      await ExcelData.loadAllExcelFiles();
      console.log("✅ Excel files processed and loaded");
    } catch (error) {
      console.log("⚠️ Excel files processing failed:", error.message);
    }
  })
  .catch(err => console.log(err));

// Routes
app.get("/", (req, res) => {
  res.send("Business Analyst API - Data Analysis and Insights");
});

// Student routes (keeping for compatibility)
app.use("/api/students", studentRoutes);
// AI routes
app.use("/api/ai", aiRoutes);
// Auth routes
app.use("/api/auth", authRoutes);

// Start server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
