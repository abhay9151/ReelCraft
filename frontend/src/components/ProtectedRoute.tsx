import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { Film } from "lucide-react";
import { useAuthStore } from "../store/auth";
import type { ReactNode } from "react";

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading, fetchMe } = useAuthStore();
  const location = useLocation();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let active = true;
    void fetchMe().finally(() => {
      if (active) setChecking(false);
    });
    return () => {
      active = false;
    };
  }, [fetchMe]);

  if (checking || loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#0A0A0F] text-white">
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-violet-600 to-blue-500"><Film className="h-5 w-5" /></span>
          <span className="text-lg font-semibold">ReelCraft</span>
        </motion.div>
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return children;
}
