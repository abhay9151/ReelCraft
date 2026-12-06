import { useState, type ComponentType, type ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { motion } from "framer-motion";
import { Check, ChevronDown, Eye, EyeOff, Film, ShieldCheck, Sparkles, Upload, WandSparkles } from "lucide-react";
import { toast } from "sonner";
import { AnimatedDemo } from "../components/AnimatedDemo";
import { GlassCard, GradientButton } from "../components/ui/design-system";
import { useAuthStore } from "../store/auth";

const loginSchema = z.object({
  email: z.string().email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
  remember: z.boolean().optional()
});

const signupSchema = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: z.string().email("Enter a valid email"),
  password: z.string().min(8, "Use at least 8 characters").regex(/[0-9]/, "Add at least one number"),
  confirmPassword: z.string(),
  terms: z.boolean().refine((value) => value, "Accept the terms to continue")
}).refine((values) => values.password === values.confirmPassword, {
  path: ["confirmPassword"],
  message: "Passwords do not match"
});

type LoginValues = z.infer<typeof loginSchema>;
type SignupValues = z.infer<typeof signupSchema>;

function Logo() {
  return (
    <div className="flex items-center gap-2">
      <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet-600 to-blue-500 text-white shadow-lg shadow-violet-500/20">
        <Film className="h-5 w-5" />
      </span>
      <span className="text-lg font-semibold tracking-tight">ReelCraft</span>
    </div>
  );
}

export function AuthPage({ mode }: { mode: "login" | "signup" }) {
  const { user, loading, login, signup } = useAuthStore();
  const location = useLocation();
  const [showPassword, setShowPassword] = useState(false);
  const [mobileAbout, setMobileAbout] = useState(false);

  if (user) {
    const destination = (location.state as { from?: string } | null)?.from || "/app";
    return <Navigate to={destination} replace />;
  }

  if (mode === "login") {
    return <LoginView
      showPassword={showPassword}
      setShowPassword={setShowPassword}
      mobileAbout={mobileAbout}
      setMobileAbout={setMobileAbout}
      isLoading={loading}
      onLogin={login}
    />;
  }
  return <SignupView
    showPassword={showPassword}
    setShowPassword={setShowPassword}
    mobileAbout={mobileAbout}
    setMobileAbout={setMobileAbout}
    isLoading={loading}
    onSignup={signup}
  />;
}

function benefits() {
  return [
    "Cut repeated takes and silences automatically",
    "Auto captions, B-roll and music",
    "Turn one long video into 3 Shorts"
  ];
}

function LeftPanel() {
  return (
    <aside className="relative hidden overflow-hidden lg:flex lg:w-[58%]">
      <div className="absolute inset-0 bg-[#0A0A0F]" />
      <motion.div className="absolute -left-24 top-10 h-72 w-72 rounded-full bg-violet-600/30 blur-[90px]" animate={{ x: [0, 70, 0], y: [0, 40, 0] }} transition={{ duration: 14, repeat: Infinity }} />
      <motion.div className="absolute bottom-10 right-10 h-80 w-80 rounded-full bg-blue-500/20 blur-[100px]" animate={{ x: [0, -60, 0], y: [0, -30, 0] }} transition={{ duration: 16, repeat: Infinity }} />
      <motion.div className="absolute left-1/2 top-1/2 h-52 w-52 rounded-full bg-pink-500/10 blur-[90px]" animate={{ scale: [1, 1.2, 1] }} transition={{ duration: 12, repeat: Infinity }} />
      <div className="relative z-10 flex w-full max-w-[700px] flex-col justify-center px-12 xl:px-16">
        <div className="mb-8 flex items-center justify-between">
          <Logo />
          <span className="rounded-full border border-white/10 bg-white/[0.05] px-3 py-1 text-xs text-white/65">AI Video Editor</span>
        </div>
        <h1 className="max-w-[650px] text-4xl font-semibold leading-[1.08] tracking-tight xl:text-5xl">
          Turn hours of raw footage into a finished video,{" "}
          <span className="bg-gradient-to-r from-violet-400 via-blue-400 to-pink-400 bg-clip-text text-transparent">just by describing it.</span>
        </h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-white/60">
          Upload your recording, tell the AI what you want, and ReelCraft builds the edit on a real timeline. You stay in control: tweak, undo, then export.
        </p>
        <div className="mt-7 max-w-xl"><AnimatedDemo /></div>
        <div className="mt-7 grid grid-cols-4 gap-2">
          {[
            ["Upload footage", Upload],
            ["AI studies it", Sparkles],
            ["Describe the edit", WandSparkles],
            ["Edit and export", Check]
          ].map(([label, Icon]) => (
            <div key={String(label)} className="rounded-xl border border-white/8 bg-white/[0.025] px-2 py-3 text-center text-xs text-white/65">
              <div className="mx-auto mb-2 grid h-7 w-7 place-items-center rounded-lg bg-white/[0.06]"><IconComponent icon={Icon as ComponentType<{ className?: string }>} /></div>
              {String(label)}
            </div>
          ))}
        </div>
        <div className="mt-6 grid grid-cols-3 gap-3 text-xs text-white/55">
          {benefits().map((benefit) => (
            <div key={benefit} className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-violet-300" /><span>{benefit}</span></div>
          ))}
        </div>
        <p className="mt-5 text-xs text-white/40">Every AI edit can be undone in one click.</p>
      </div>
    </aside>
  );
}

function IconComponent({ icon }: { icon: ComponentType<{ className?: string }> }) {
  const Icon = icon;
  return <Icon className="h-3.5 w-3.5" />;
}

function MobileIntro({ open, setOpen }: { open: boolean; setOpen: (value: boolean) => void }) {
  return (
    <div className="mb-5 lg:hidden">
      <button type="button" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm" aria-expanded={open}>
        <span>What is ReelCraft?</span><ChevronDown className={`h-4 w-4 transition ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-xl border border-white/10 bg-white/[0.025] p-3 text-xs text-white/60">
          {benefits().map((benefit) => <p key={benefit}>• {benefit}</p>)}
        </div>
      )}
    </div>
  );
}

function LoginView(props: {
  showPassword: boolean;
  setShowPassword: (value: boolean) => void;
  mobileAbout: boolean;
  setMobileAbout: (value: boolean) => void;
  isLoading: boolean;
  onLogin: (email: string, password: string) => Promise<void>;
}) {
  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { remember: true } });
  async function submit(values: LoginValues) {
    if (props.isLoading) return;
    try {
      await props.onLogin(values.email, values.password);
      toast.success("Welcome back");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Login failed");
    }
  }
  return (
    <main className="min-h-screen bg-[#0A0A0F] text-white lg:flex">
      <LeftPanel />
      <section className="flex min-h-screen flex-1 items-center justify-center px-5 py-8">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><Logo /></div>
          <p className="mb-5 text-sm text-white/55 lg:hidden">Describe the edit. AI builds the timeline.</p>
          <MobileIntro open={props.mobileAbout} setOpen={props.setMobileAbout} />
          <GlassCard className="p-6 sm:p-8" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
            <p className="mb-6 text-sm text-white/55">Welcome back. Continue editing your projects.</p>
            <form onSubmit={form.handleSubmit(submit)} className="space-y-4" noValidate>
              <Field label="Email" error={form.formState.errors.email?.message}>
                <input {...form.register("email")} type="email" autoComplete="email" className="auth-input" aria-invalid={Boolean(form.formState.errors.email)} />
              </Field>
              <Field label="Password" error={form.formState.errors.password?.message}>
                <div className="relative">
                  <input {...form.register("password")} type={props.showPassword ? "text" : "password"} autoComplete="current-password" className="auth-input pr-11" aria-invalid={Boolean(form.formState.errors.password)} />
                  <button type="button" onClick={() => props.setShowPassword(!props.showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/45" aria-label={props.showPassword ? "Hide password" : "Show password"}>{props.showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                </div>
              </Field>
              <div className="flex items-center justify-between text-xs">
                <label className="flex items-center gap-2 text-white/60"><input type="checkbox" {...form.register("remember")} /> Remember me</label>
                <button type="button" className="text-violet-300 hover:text-violet-200">Forgot password?</button>
              </div>
              <GradientButton type="submit" isLoading={props.isLoading} className="w-full">{props.isLoading ? "Signing in..." : "Sign in"}</GradientButton>
              <Divider />
              <button type="button" className="flex h-11 w-11 w-full items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] text-sm font-medium transition hover:bg-white/[0.07]" onClick={() => toast.info("Google sign-in will be available with your OAuth provider")}>Continue with Google</button>
            </form>
            <p className="mt-6 text-center text-sm text-white/55">New to ReelCraft? <Link className="text-violet-300 hover:text-violet-200" to="/signup">Create an account</Link></p>
          </GlassCard>
        </div>
      </section>
    </main>
  );
}

function SignupView(props: {
  showPassword: boolean;
  setShowPassword: (value: boolean) => void;
  mobileAbout: boolean;
  setMobileAbout: (value: boolean) => void;
  isLoading: boolean;
  onSignup: (name: string, email: string, password: string) => Promise<void>;
}) {
  const form = useForm<SignupValues>({ resolver: zodResolver(signupSchema), defaultValues: { terms: false } });
  const password = form.watch("password") || "";
  const strength = password.length >= 12 && /[0-9]/.test(password) && /[A-Z]/.test(password) ? 3 : password.length >= 8 && /[0-9]/.test(password) ? 2 : password.length > 0 ? 1 : 0;
  async function submit(values: SignupValues) {
    if (props.isLoading) return;
    try {
      await props.onSignup(values.name, values.email, values.password);
      toast.success("ReelCraft account created");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Signup failed");
    }
  }
  return (
    <main className="min-h-screen bg-[#0A0A0F] text-white lg:flex">
      <LeftPanel />
      <section className="flex min-h-screen flex-1 items-center justify-center px-5 py-8">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><Logo /></div>
          <p className="mb-5 text-sm text-white/55 lg:hidden">Describe the edit. AI builds the timeline.</p>
          <MobileIntro open={props.mobileAbout} setOpen={props.setMobileAbout} />
          <GlassCard className="p-6 sm:p-8" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
            <p className="mb-6 text-sm text-white/55">Create your free account and make your first AI edit in minutes.</p>
            <form onSubmit={form.handleSubmit(submit)} className="space-y-4" noValidate>
              <Field label="Name" error={form.formState.errors.name?.message}><input {...form.register("name")} autoComplete="name" className="auth-input" /></Field>
              <Field label="Email" error={form.formState.errors.email?.message}><input {...form.register("email")} type="email" autoComplete="email" className="auth-input" /></Field>
              <Field label="Password" error={form.formState.errors.password?.message}>
                <div className="relative">
                  <input {...form.register("password")} type={props.showPassword ? "text" : "password"} autoComplete="new-password" className="auth-input pr-11" />
                  <button type="button" onClick={() => props.setShowPassword(!props.showPassword)} className="absolute right-3 top-1/2 -translate-y-1/2 text-white/45" aria-label={props.showPassword ? "Hide password" : "Show password"}>{props.showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1">{[1, 2, 3].map((level) => <span key={level} className={`h-1 rounded-full ${strength >= level ? level === 3 ? "bg-emerald-400" : level === 2 ? "bg-amber-400" : "bg-red-400" : "bg-white/10"}`} />)}</div>
              </Field>
              <Field label="Confirm password" error={form.formState.errors.confirmPassword?.message}><input {...form.register("confirmPassword")} type={props.showPassword ? "text" : "password"} autoComplete="new-password" className="auth-input" /></Field>
              <label className="flex items-start gap-2 text-xs text-white/55"><input type="checkbox" {...form.register("terms")} className="mt-0.5" /><span>I agree to the terms and privacy policy.</span></label>
              {form.formState.errors.terms && <p className="text-xs text-red-300">{form.formState.errors.terms.message}</p>}
              <GradientButton type="submit" isLoading={props.isLoading} className="w-full">{props.isLoading ? "Creating account..." : "Create account"}</GradientButton>
            </form>
            <p className="mt-6 text-center text-sm text-white/55">Already have an account? <Link className="text-violet-300 hover:text-violet-200" to="/login">Sign in</Link></p>
          </GlassCard>
        </div>
      </section>
    </main>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <motion.label className="block" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }}>
      <span className="mb-1.5 block text-sm font-medium text-white/75">{label}</span>
      {children}
      {error && <motion.span role="alert" initial={{ opacity: 0, x: 4 }} animate={{ opacity: 1, x: [0, -4, 4, 0] }} className="mt-1.5 block text-xs text-red-300">{error}</motion.span>}
    </motion.label>
  );
}

function Divider() {
  return <div className="flex items-center gap-3 text-xs text-white/35"><span className="h-px flex-1 bg-white/10" />or<span className="h-px flex-1 bg-white/10" /></div>;
}
