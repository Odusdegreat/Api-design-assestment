/// <reference types="bun-types" />

import dotenv from "dotenv";
dotenv.config();

import express from "express";
import type { Request, Response } from "express";
import cors from "cors";
import axios from "axios";
import mongoose from "mongoose";
import { v7 as uuidv7 } from "uuid";

// =====================
// CONFIG
// =====================
const PORT = process.env.PORT || 4000;
const MONGO_URI = process.env.MONGO_URI;

// =====================
// INIT APP
// =====================
const app = express();
app.use(cors({ origin: "*" }));
app.use(express.json());

// =====================
// SCHEMA & MODEL
// =====================
const profileSchema = new mongoose.Schema({
  id: { type: String, unique: true },
  name: { type: String, unique: true, lowercase: true, trim: true },
  gender: String,
  gender_probability: Number,
  sample_size: Number,
  age: Number,
  age_group: String,
  country_id: String,
  country_probability: Number,
  created_at: { type: String, default: () => new Date().toISOString() },
});

const Profile = mongoose.model("Profile", profileSchema);

// =====================
// HELPERS
// =====================
const getAgeGroup = (age: number): string => {
  if (age <= 12) return "child";
  if (age <= 19) return "teenager";
  if (age <= 59) return "adult";
  return "senior";
};

// =====================
// CONNECT DB
// =====================
async function connectDB() {
  if (!MONGO_URI) {
    console.error("❌ MONGO_URI is missing in .env file");
    process.exit(1);
  }

  try {
    await mongoose.connect(MONGO_URI);
    console.log("MongoDB connected 🚀");
  } catch (err) {
    console.error("MongoDB connection failed ❌");
    console.error(err);
    process.exit(1);
  }
}

// =====================
// ROUTES
// =====================
app.get("/", (_req: Request, res: Response) => {
  res.send("Stage 1 API running 🚀");
});

// CREATE PROFILE
app.post("/api/profiles", async (req: Request, res: Response) => {
  try {
    let { name } = req.body;

    if (!name || typeof name !== "string") {
      return res.status(400).json({
        status: "error",
        message: "Valid name is required",
      });
    }

    name = name.trim().toLowerCase();

    // Idempotency check
    const existing = await Profile.findOne({ name });
    if (existing) {
      return res.status(200).json({
        status: "success",
        message: "Profile exists",
        data: existing,
      });
    }

    // External API calls
    const [gRes, aRes, nRes] = await Promise.all([
      axios.get(`https://api.genderize.io?name=${name}`),
      axios.get(`https://api.agify.io?name=${name}`),
      axios.get(`https://api.nationalize.io?name=${name}`),
    ]);

    const g = gRes.data;
    const a = aRes.data;
    const n = nRes.data;

    if (!g.gender || a.age === null || !n.country || n.country.length === 0) {
      return res.status(502).json({
        status: "error",
        message: "External APIs failed to provide full data for this name",
      });
    }

    const topCountry = n.country.reduce((prev: any, curr: any) =>
      curr.probability > prev.probability ? curr : prev,
    );

    const newProfile = await Profile.create({
      id: uuidv7(),
      name,
      gender: g.gender,
      gender_probability: g.probability,
      sample_size: g.count,
      age: a.age,
      age_group: getAgeGroup(a.age),
      country_id: topCountry.country_id,
      country_probability: topCountry.probability,
    });

    return res.status(201).json({ status: "success", data: newProfile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ status: "error", message: "Internal server error" });
  }
});

// GET ALL PROFILES (with filtering)
app.get("/api/profiles", async (req: Request, res: Response) => {
  try {
    const { gender, country_id, age_group } = req.query;

    const query: any = {};
    if (gender) query.gender = String(gender).toLowerCase();
    if (country_id) query.country_id = String(country_id).toUpperCase();
    if (age_group) query.age_group = String(age_group).toLowerCase();

    const results = await Profile.find(query);
    res.json({ status: "success", count: results.length, data: results });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Search failed" });
  }
});

// GET SINGLE PROFILE
app.get(
  "/api/profiles/:id",
  async (req: Request<{ id: string }>, res: Response) => {
    try {
      const profile = await Profile.findOne({ id: req.params.id });

      if (!profile) {
        return res.status(404).json({ status: "error", message: "Not found" });
      }

      res.json({ status: "success", data: profile });
    } catch (error) {
      res
        .status(500)
        .json({ status: "error", message: "Internal server error" });
    }
  },
);

// DELETE PROFILE
app.delete(
  "/api/profiles/:id",
  async (req: Request<{ id: string }>, res: Response) => {
    try {
      const deleted = await Profile.findOneAndDelete({ id: req.params.id });

      if (!deleted) {
        return res.status(404).json({ status: "error", message: "Not found" });
      }

      res.status(204).send();
    } catch (error) {
      res
        .status(500)
        .json({ status: "error", message: "Internal server error" });
    }
  },
);

// =====================
// STARTUP
// =====================
await connectDB();

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT} 🚀`);
});
