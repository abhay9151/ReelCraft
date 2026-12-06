import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { User } from "../models/User.js";
import { asyncHandler } from "./asyncHandler.js";
import { HttpError } from "../services/errors.js";
import {
  authCookieOptions,
  requireAuth,
  signAuthToken
} from "../middleware/auth.js";

const passwordSchema = z.string()
  .min(8)
  .regex(/[0-9]/, "Password must contain at least one number");

const signupSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email(),
  password: passwordSchema
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1)
});

export const authRouter = Router();

authRouter.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

authRouter.post("/signup", asyncHandler(async (request, response) => {
  const body = signupSchema.parse(request.body);
  const email = body.email.toLowerCase();
  if (await User.findOne({ email })) {
    throw new HttpError(409, "An account with this email already exists");
  }
  const passwordHash = await bcrypt.hash(body.password, 12);
  const user = await User.create({
    name: body.name,
    email,
    passwordHash
  });
  response.cookie("clipforge_token", signAuthToken(user._id.toString()), authCookieOptions());
  response.status(201).json({
    user: {
      _id: user._id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl
    }
  });
}));

authRouter.post("/login", asyncHandler(async (request, response) => {
  const body = loginSchema.parse(request.body);
  const user = await User.findOne({ email: body.email.toLowerCase() }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(body.password, user.passwordHash))) {
    throw new HttpError(401, "Invalid email or password");
  }
  response.cookie("clipforge_token", signAuthToken(user._id.toString()), authCookieOptions());
  response.json({
    user: {
      _id: user._id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl
    }
  });
}));

authRouter.post("/logout", (_request, response) => {
  response.clearCookie("clipforge_token", authCookieOptions());
  response.status(204).end();
});

authRouter.get("/me", requireAuth, asyncHandler(async (request, response) => {
  response.json({
    user: {
      _id: request.user!._id,
      name: request.user!.name,
      email: request.user!.email,
      avatarUrl: request.user!.avatarUrl
    }
  });
}));
