/// <reference types="bun-types" />

import express from "express";
import type { Request, Response } from "express";
import cors from "cors";
import axios from "axios";
import postgres from "postgres";
import { v7 as uuidv7 } from "uuid";

// =====================
// INIT
// =====================
const app = express();
const PORT = process.env.PORT || 4000;
const sql = postgres(process.env.DATABASE_URL!);

app.use(cors({ origin: "*" }));
app.use(express.json());

// =====================
// CREATE TABLE
// =====================
await sql`
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    name TEXT UNIQUE NOT NULL,
    gender TEXT,
    gender_probability FLOAT,
    sample_size INT,
    age INT,
    age_group TEXT,
    country_id TEXT,
    country_probability FLOAT,
    created_at TEXT
  )
`;
console.log("Database ready 🚀");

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
    const [existing] = await sql`
      SELECT * FROM profiles WHERE name = ${name}
    `;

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

    const [profile] = await sql`
      INSERT INTO profiles (
        id, name, gender, gender_probability, sample_size,
        age, age_group, country_id, country_probability, created_at
      ) VALUES (
        ${uuidv7()},
        ${name},
        ${g.gender},
        ${g.probability},
        ${g.count},
        ${a.age},
        ${getAgeGroup(a.age)},
        ${topCountry.country_id},
        ${topCountry.probability},
        ${new Date().toISOString()}
      )
      RETURNING *
    `;

    return res.status(201).json({ status: "success", data: profile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ status: "error", message: "Internal server error" });
  }
});

// GET ALL PROFILES (with filtering)
app.get("/api/profiles", async (req: Request, res: Response) => {
  try {
    const { gender, country_id, age_group } = req.query;

    const results = await sql`
      SELECT id, name, gender, age, age_group, country_id
      FROM profiles
      WHERE
        ${gender ? sql`gender = ${String(gender).toLowerCase()}` : sql`TRUE`}
        AND ${country_id ? sql`country_id = ${String(country_id).toUpperCase()}` : sql`TRUE`}
        AND ${age_group ? sql`age_group = ${String(age_group).toLowerCase()}` : sql`TRUE`}
    `;

    res.json({ status: "success", count: results.length, data: results });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Search failed" });
  }
});

// GET SINGLE PROFILE
app.get("/api/profiles/:id", async (req: Request<{ id: string }>, res: Response) => {
  try {
    const [profile] = await sql`
      SELECT * FROM profiles WHERE id = ${req.params.id}
    `;

    if (!profile) {
      return res.status(404).json({ status: "error", message: "Not found" });
    }

    res.json({ status: "success", data: profile });
  } catch (error) {
    res.status(500).json({ status: "error", message: "Internal server error" });
  }
});

// DELETE PROFILE
app.delete("/api/profiles/:id", async (req: Request<{ id: string }>, res: Response) => {
  try {
    const [deleted] = await sql`
      DELETE FROM profiles WHERE id = ${req.params.id} RETURNING *
    `;

    if (!deleted) {
      return res.status(404).json({ status: "error", message: "Not found" });
    }

    res.status(204).send();
  } catch (error) {
    res.status(500).json({ status: "error", message: "Internal server error" });
  }
});

// =====================
// START SERVER
// =====================
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT} 🚀`);
});