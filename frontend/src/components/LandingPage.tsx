import React, { useState } from "react";
import { LogIn, Moon, Sun, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LanguageSelector } from "./LanguageSelector";
import { VideoTutorialModal, CALIBRAI_TUTORIAL_VIDEOS } from "./AppTutorial";
import { useTranslation } from "../i18n";

interface LandingPageProps {
  onLoginClick: () => void;
  onRegisterClick: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
}

type StageId = "s1" | "s2" | "s3" | "s4";

export const LandingPage: React.FC<LandingPageProps> = ({
  onLoginClick,
  onRegisterClick,
  isDark,
  onToggleTheme,
}) => {
  const { t } = useTranslation();
  const [activeStage, setActiveStage] = useState<StageId>("s1");
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);

  const stageRows: Record<StageId, Array<[string, string]>> = {
    s1: [
      [t("landing.s1K1"), t("landing.s1V1")],
      [t("landing.s1K2"), t("landing.s1V2")],
      [t("landing.s1K3"), t("landing.s1V3")],
    ],
    s2: [
      [t("landing.s2K1"), t("landing.s2V1")],
      [t("landing.s2K2"), t("landing.s2V2")],
      [t("landing.s2K3"), t("landing.s2V3")],
    ],
    s3: [
      [t("landing.s3K1"), t("landing.s3V1")],
      [t("landing.s3K2"), t("landing.s3V2")],
      [t("landing.s3K3"), t("landing.s3V3")],
    ],
    s4: [
      [t("landing.s4K1"), t("landing.s4V1")],
      [t("landing.s4K2"), t("landing.s4V2")],
      [t("landing.s4K3"), t("landing.s4V3")],
    ],
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col font-sans">
      {/* Topbar */}
      <header className="sticky top-0 z-30 bg-background/95 backdrop-blur-sm border-t-[3px] border-t-foreground border-b border-b-border">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          {/* Brand with stacked subtitle */}
          <div className="flex items-center gap-2.5 shrink-0">
            <img
              src="/favicon.svg?v=3.0"
              alt="CalibrAI Logo"
              className="w-8 h-8 rounded-sm shrink-0"
            />
            <div className="flex flex-col leading-tight">
              <span className="font-serif font-bold text-base tracking-tight text-foreground">
                CalibrAI
              </span>
              <span className="text-[11px] font-mono text-muted-foreground">
                {t("landing.workbench")}
              </span>
            </div>
          </div>

          {/* Right actions */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <LanguageSelector variant="outline" showLabel={false} />
            <Button
              type="button"
              variant="outline"
              size="icon"
                        aria-label={isDark ? t("common.lightMode") : t("common.darkMode")}
              onClick={onToggleTheme}
              title={isDark ? t("common.lightMode") : t("common.darkMode")}
              className="h-8 w-8 rounded-sm border-border shrink-0 cursor-pointer"
            >
              {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setActiveVideoId(CALIBRAI_TUTORIAL_VIDEOS[0].id)}
              className="h-8 px-3 text-xs font-medium rounded-sm border-border whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t("landing.tutorials")}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={onLoginClick}
              className="h-8 px-3 text-xs font-semibold rounded-sm gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span>{t("landing.login")}</span>
            </Button>
          </div>
        </div>
      </header>

      {/* Main Hero + Interactive 4-stage Showcase */}
      <main className="flex-1 flex flex-col justify-center max-w-5xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        <div className="max-w-2xl mx-auto text-center space-y-4">
          <div className="inline-block px-3 py-1 rounded-sm text-xs font-mono border border-primary/30 bg-primary/10 text-primary">
            {t("landing.badge")}
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-bold leading-tight text-foreground">
            {t("landing.heroTitle")
              .split(/(\*[^*]+\*)/g)
              .map((part, idx) =>
                part.startsWith("*") && part.endsWith("*") ? (
                  <em key={idx} className="italic">
                    {part.slice(1, -1)}
                  </em>
                ) : (
                  <React.Fragment key={idx}>{part}</React.Fragment>
                )
              )}
          </h1>
          <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
            {t("landing.heroSubtitle")}
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 pt-1">
            <Button
              type="button"
              onClick={onLoginClick}
              className="h-9 px-4 text-xs font-semibold rounded-sm gap-1.5 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{t("landing.login")}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onRegisterClick}
              className="h-9 px-4 text-xs font-medium rounded-sm border-border gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t("landing.register")}</span>
            </Button>
          </div>
        </div>

        {/* 4-stage interactive showcase with equal-width buttons (2x2 on narrow, 4x1 on wide) */}
        <section className="rounded-lg border border-border bg-card overflow-hidden shadow-sm">
          <div className="p-2.5 border-b border-border bg-muted/40 grid grid-cols-2 lg:grid-cols-4 gap-2">
            {(["s1", "s2", "s3", "s4"] as const).map((id) => {
              const active = activeStage === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveStage(id)}
                  className={`w-full px-3 py-2 rounded-sm text-xs text-center whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "bg-muted text-foreground/80 hover:text-foreground font-medium"
                  }`}
                >
                  {t(`landing.${id}Tab`)}
                </button>
              );
            })}
          </div>

          <div className="p-5 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-5 items-center">
            <div className="md:col-span-7 space-y-2">
              <h2 className="font-serif font-bold text-lg text-foreground">
                {t(`landing.${activeStage}Title`)}
              </h2>
              <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                {t(`landing.${activeStage}Desc`)}
              </p>
            </div>
            <div className="md:col-span-5 rounded-sm border border-border bg-background p-3.5 space-y-2.5 text-xs">
              {stageRows[activeStage].map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">{k}</span>
                  <span className="font-mono text-muted-foreground text-right">{v}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <VideoTutorialModal
        activeVideoId={activeVideoId}
        onSelectVideo={(vid) => setActiveVideoId(vid)}
        onClose={() => setActiveVideoId(null)}
      />
    </div>
  );
};
