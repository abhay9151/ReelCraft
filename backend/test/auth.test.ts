import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import request from "supertest";
import bcrypt from "bcryptjs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { authRouter } from "../src/api/controllers/auth.js";
import { requireAuth } from "../src/api/middleware/auth.js";
import { HttpError } from "../src/api/services/errors.js";

const mocks = vi.hoisted(() => ({
  findOne: vi.fn(),
  create: vi.fn(),
  findById: vi.fn()
}));

vi.mock("../src/api/models/User.js", () => ({
  User: {
    findOne: mocks.findOne,
    create: mocks.create,
    findById: mocks.findById
  }
}));

function app() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use("/auth", authRouter);
  app.get("/protected", requireAuth, (_request, response) => response.json({ ok: true }));
  const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
    if (error instanceof HttpError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    response.status(500).json({ error: "Internal server error" });
  };
  app.use(errorHandler);
  return app;
}

describe("ClipForge authentication", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = "clipforge-vitest-secret-with-sufficient-length";
  });

  beforeEach(() => {
    mocks.findOne.mockReset();
    mocks.create.mockReset();
    mocks.findById.mockReset();
  });

  it("signs up a valid user", async () => {
    mocks.findOne.mockResolvedValue(null);
    mocks.create.mockResolvedValue({
      _id: { toString: () => "507f1f77bcf86cd799439011" },
      name: "Ada",
      email: "ada@example.com"
    });

    const response = await request(app())
      .post("/auth/signup")
      .send({ name: "Ada", email: "Ada@Example.com", password: "Strong123" });

    expect(response.status).toBe(201);
    expect(response.headers["set-cookie"]?.[0]).toContain("clipforge_token=");
  });

  it("logs in a valid password", async () => {
    const passwordHash = await bcrypt.hash("Strong123", 4);
    mocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: { toString: () => "507f1f77bcf86cd799439011" },
        name: "Ada",
        email: "ada@example.com",
        passwordHash
      })
    });

    const response = await request(app())
      .post("/auth/login")
      .send({ email: "ada@example.com", password: "Strong123" });

    expect(response.status).toBe(200);
  });

  it("rejects a wrong password", async () => {
    const passwordHash = await bcrypt.hash("Strong123", 4);
    mocks.findOne.mockReturnValue({
      select: vi.fn().mockResolvedValue({
        _id: { toString: () => "507f1f77bcf86cd799439011" },
        name: "Ada",
        email: "ada@example.com",
        passwordHash
      })
    });

    const response = await request(app())
      .post("/auth/login")
      .send({ email: "ada@example.com", password: "Wrong123" });

    expect(response.status).toBe(401);
  });

  it("rejects protected routes without a cookie", async () => {
    const response = await request(app()).get("/protected");
    expect(response.status).toBe(401);
  });
});
