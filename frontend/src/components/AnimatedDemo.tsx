import { motion, useReducedMotion } from "framer-motion";
import { Check, Clapperboard, MessageCircle, Sparkles } from "lucide-react";

export function AnimatedDemo() {
  const reduced = useReducedMotion();
  if (reduced) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#12121A]/90 p-4">
        <div className="flex items-center gap-2 text-sm text-emerald-300"><Check className="h-4 w-4" /> Ready to export</div>
      </div>
    );
  }
  return (
    <motion.div
      className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#12121A]/90 p-3 shadow-[0_24px_80px_rgba(76,29,149,.2)]"
      animate={{ opacity: [1, 1, 1, 1] }}
      transition={{ duration: 14, repeat: Infinity, repeatDelay: 1 }}
    >
      <div className="mb-3 flex items-center gap-2 rounded-xl bg-white/[0.05] px-3 py-2 text-xs text-white/75">
        <MessageCircle className="h-4 w-4 text-violet-300" />
        Make this an 8-minute YouTube video, remove repeated takes, add B-roll
      </div>
      <motion.div
        className="mb-3 flex items-center gap-2 rounded-xl border border-violet-400/15 bg-violet-400/[0.07] px-3 py-2 text-xs"
        initial={{ opacity: 0 }}
        animate={{ opacity: [0, 1, 1, 1, 0] }}
        transition={{ duration: 14, repeat: Infinity, repeatDelay: 1 }}
      >
        <Sparkles className="h-4 w-4 text-violet-300" />
        AI is editing your timeline...
      </motion.div>
      <div className="grid grid-cols-[34px_1fr] gap-2">
        <div className="rounded-lg border border-white/5 bg-white/[0.03] p-1">
          <Clapperboard className="h-4 w-4 text-white/40" />
        </div>
        <div className="space-y-1.5">
          {[0, 1, 2].map((index) => (
            <motion.div
              key={index}
              className="h-7 rounded-md border border-blue-400/15 bg-gradient-to-r from-violet-500/35 to-blue-500/25"
              initial={{ opacity: 0, x: -24, scaleX: 0.5 }}
              animate={{ opacity: [0, 1, 1, 1, 0], x: [-24, 0, 0, 0, 0], scaleX: [0.5, 1, 1, 1, 1] }}
              transition={{ duration: 14, delay: 3 + index * 1.2, repeat: Infinity, repeatDelay: 1 }}
            />
          ))}
        </div>
      </div>
      <motion.div
        className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2.5 py-1 text-xs text-emerald-300"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: [0, 0, 1, 1, 0], y: [8, 8, 0, 0, 8] }}
        transition={{ duration: 14, repeat: Infinity, repeatDelay: 1 }}
      >
        <Check className="h-3.5 w-3.5" /> Ready to export
      </motion.div>
    </motion.div>
  );
}
