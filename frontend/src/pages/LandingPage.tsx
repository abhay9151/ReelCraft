import { motion } from "framer-motion";
import { ArrowRight, Captions, Clapperboard, Film, FolderUp, Sparkles, WandSparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { AnimatedDemo } from "../components/AnimatedDemo";
import { GlassCard, GradientButton } from "../components/ui/design-system";

const features = [
  { title: "AI edit", text: "Describe the final cut in plain English.", icon: WandSparkles },
  { title: "Remove repeated takes", text: "Cut flubs and repeated passages automatically.", icon: Sparkles },
  { title: "B-roll", text: "Find and place relevant visuals on the timeline.", icon: Clapperboard },
  { title: "Auto captions", text: "Generate editable, timed captions.", icon: Captions },
  { title: "Shorts generator", text: "Turn one long video into 3 Shorts.", icon: Film },
  { title: "Undo AI edits", text: "Every generated change stays editable and reversible.", icon: ArrowRight }
];

export function LandingPage() {
  return (
    <div className="min-h-screen overflow-hidden bg-[#0A0A0F] text-white">
      <nav className="fixed inset-x-0 top-0 z-50 border-b border-white/8 bg-[#0A0A0F]/75 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-5">
          <Link to="/" className="flex items-center gap-2" aria-label="ReelCraft home">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-violet-600 to-blue-500"><Film className="h-5 w-5" /></span>
            <span className="font-semibold">ReelCraft</span>
          </Link>
          <div className="hidden items-center gap-7 text-sm text-white/65 md:flex">
            <a href="#features" className="transition hover:text-white">Features</a>
            <a href="#how" className="transition hover:text-white">How it works</a>
            <Link to="/login" className="transition hover:text-white">Login</Link>
          </div>
          <Link to="/signup"><GradientButton className="min-h-10 px-4">Get started</GradientButton></Link>
        </div>
      </nav>

      <main>
        <section className="relative mx-auto grid min-h-[680px] max-w-7xl items-center gap-10 px-5 pb-16 pt-28 lg:grid-cols-[1.05fr_.95fr]">
          <div className="absolute -left-40 top-20 h-96 w-96 rounded-full bg-violet-600/20 blur-[120px]" />
          <motion.div initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55 }} className="relative z-10">
            <span className="inline-flex items-center gap-2 rounded-full border border-violet-400/20 bg-violet-400/10 px-3 py-1 text-xs text-violet-200">
              <Sparkles className="h-3.5 w-3.5" /> AI-native video editing
            </span>
            <h1 className="mt-6 max-w-3xl text-5xl font-semibold leading-[1.02] tracking-tight sm:text-6xl xl:text-7xl">
              Describe the edit.<br />
              <span className="bg-gradient-to-r from-violet-400 via-blue-400 to-pink-400 bg-clip-text text-transparent">Get the finished video.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-8 text-white/60">
              Upload long raw footage, describe the story you want, and ReelCraft builds a real timeline you can still change, undo and export.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/signup"><GradientButton className="w-full sm:w-auto">Start editing free <ArrowRight className="h-4 w-4" /></GradientButton></Link>
              <a href="#how"><button type="button" className="h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-5 text-sm font-medium transition hover:-translate-y-0.5 hover:bg-white/[0.08] sm:w-auto">See how it works</button></a>
            </div>
          </motion.div>
          <motion.div initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.65, delay: 0.12 }} className="relative z-10">
            <AnimatedDemo />
          </motion.div>
        </section>

        <section id="how" className="mx-auto max-w-7xl px-5 py-20">
          <p className="text-xs font-medium uppercase tracking-[0.24em] text-violet-300">How it works</p>
          <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["1", "Upload", "Add your long recording."],
              ["2", "AI studies", "It finds scenes, speech and silences."],
              ["3", "Prompt", "Tell ReelCraft the edit you want."],
              ["4", "Export", "Tweak the timeline, undo and export."]
            ].map(([number, title, text], index) => (
              <motion.div key={title} initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: index * 0.08 }} className="rounded-2xl border border-white/10 bg-white/[0.025] p-5">
                <span className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-violet-500/30 to-blue-500/30 text-xs font-mono text-blue-200">{number}</span>
                <h2 className="mt-5 font-semibold">{title}</h2>
                <p className="mt-2 text-sm leading-6 text-white/55">{text}</p>
              </motion.div>
            ))}
          </div>
        </section>

        <section id="features" className="mx-auto max-w-7xl px-5 py-20">
          <div className="mb-8">
            <p className="text-xs font-medium uppercase tracking-[0.24em] text-violet-300">Built for the whole edit</p>
            <h2 className="mt-3 text-3xl font-semibold">Everything an AI editor needs.</h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {features.map((feature, index) => {
              const Icon = feature.icon;
              return (
                <motion.div key={feature.title} initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: (index % 3) * 0.08 }}>
                  <GlassCard className="h-full p-5 transition duration-300 hover:-translate-y-1 hover:border-violet-400/25 hover:shadow-[0_20px_60px_rgba(124,58,237,.12)]">
                    <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-violet-300"><Icon className="h-5 w-5" /></span>
                    <h3 className="mt-5 font-semibold">{feature.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-white/55">{feature.text}</p>
                  </GlassCard>
                </motion.div>
              );
            })}
          </div>
        </section>

        <section className="mx-auto max-w-7xl px-5 pb-20">
          <GlassCard className="overflow-hidden p-8 text-center sm:p-12" initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }}>
            <FolderUp className="mx-auto h-8 w-8 text-violet-300" />
            <h2 className="mt-5 text-3xl font-semibold">Turn your next recording into a finished story.</h2>
            <p className="mx-auto mt-3 max-w-xl text-white/55">Upload footage, describe the edit, and keep full control of the real timeline.</p>
            <Link to="/signup" className="mt-7 inline-flex"><GradientButton>Get started with ReelCraft</GradientButton></Link>
          </GlassCard>
        </section>
      </main>

      <footer className="border-t border-white/8 px-5 py-7">
        <div className="mx-auto flex max-w-7xl items-center justify-between text-xs text-white/40">
          <span>© 2026 ReelCraft</span>
          <span>AI-native video editing</span>
        </div>
      </footer>
    </div>
  );
}
