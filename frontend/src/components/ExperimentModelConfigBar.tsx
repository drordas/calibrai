import React from "react";
import { Sliders, Thermometer, Repeat2, Brain, Hash, ChevronDown } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { ExperimentDetail } from "../types";
import { useTranslation } from "../i18n";

interface ExperimentModelConfigBarProps {
  experimentDetail?: ExperimentDetail | null;
  hiddenModelIds?: string[];
}

function getOllamaParam<T>(
  map: Record<string, T> | undefined | null,
  modelId: string
): T | undefined {
  if (!map || typeof map !== "object") return undefined;
  if (map[modelId] !== undefined) return map[modelId];
  const bare = modelId.includes("/") ? modelId.split("/").slice(1).join("/") : modelId;
  if (map[bare] !== undefined) return map[bare];
  const last = modelId.split("/").pop() || modelId;
  if (map[last] !== undefined) return map[last];
  return undefined;
}

export const ExperimentModelConfigBar: React.FC<ExperimentModelConfigBarProps> = ({
  experimentDetail,
  hiddenModelIds = [],
}) => {
  const { t } = useTranslation();

  if (!experimentDetail) return null;

  const modelIds = (experimentDetail.model_ids || []).filter(
    (id) => !hiddenModelIds.includes(id)
  );
  const ollamaModels = modelIds.filter(
    (id) => id.toLowerCase().startsWith("ollama/") || id.toLowerCase().includes("ollama")
  );

  if (ollamaModels.length === 0) return null;

  const evalSpec = experimentDetail.eval_spec || {};
  const tempsMap: Record<string, number> = {
    ...(evalSpec.model_temperatures || {}),
    ...(experimentDetail.model_temperatures || {}),
  };
  const repeatsMap: Record<string, number> = {
    ...(evalSpec.model_repeat_penalties || {}),
    ...(experimentDetail.model_repeat_penalties || {}),
  };
  const thinksMap: Record<string, string | boolean> = {
    ...(evalSpec.model_thinking || {}),
    ...(experimentDetail.model_thinking || {}),
  };
  const globalOpts = (evalSpec.ollama_options || {}) as Record<string, any>;
  const perModelOptsMap = (evalSpec.ollama_model_options || {}) as Record<string, Record<string, any>>;

  return (
    <details
      open
      className="group bg-card border border-border rounded-sm overflow-hidden"
    >
      <summary className="list-none cursor-pointer p-3 px-4 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors select-none">
        <div className="flex items-center gap-2 text-xs font-serif font-bold text-foreground">
          <ChevronDown className="w-4 h-4 text-primary transition-transform duration-200 -rotate-90 group-open:rotate-0 shrink-0" />
          <Sliders className="w-4 h-4 text-primary shrink-0" />
          <span>Configuración de Modelos Ollama</span>
        </div>
        <Badge
          variant="outline"
          className="text-[10px] font-mono bg-muted text-muted-foreground border-border"
        >
          {ollamaModels.length} {ollamaModels.length === 1 ? "modelo" : "modelos"}
        </Badge>
      </summary>

      <div className="p-3 px-4 border-t border-border bg-muted/15 overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-border/60 text-left text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
              <th className="py-1.5 pr-4 font-semibold">Modelo</th>
              <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                <span className="inline-flex items-center gap-1">
                  <Thermometer className="w-3 h-3 text-amber-500" />
                  Temperatura
                </span>
              </th>
              <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                <span className="inline-flex items-center gap-1">
                  <Repeat2 className="w-3 h-3 text-blue-500" />
                  repeat_penalty
                </span>
              </th>
              <th className="py-1.5 px-3 font-semibold whitespace-nowrap">
                <span className="inline-flex items-center gap-1">
                  <Hash className="w-3 h-3 text-muted-foreground" />
                  {t("models.seedLabel")}
                </span>
              </th>
              <th className="py-1.5 pl-3 font-semibold whitespace-nowrap">Otros</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {ollamaModels.map((modelId) => {
              const shortName = modelId.startsWith("ollama/")
                ? modelId.slice("ollama/".length)
                : modelId.split("/").pop() || modelId;

              const rawTemp = getOllamaParam(tempsMap, modelId);
              const tempVal = rawTemp !== undefined ? Number(rawTemp) : 0.8;
              const isTempDef = rawTemp === undefined;

              const rawRepeat = getOllamaParam(repeatsMap, modelId);
              const repeatVal = rawRepeat !== undefined ? Number(rawRepeat) : 1.1;
              const isRepeatDef = rawRepeat === undefined;

              const perModelOpts = getOllamaParam(perModelOptsMap, modelId) || {};
              const mergedOpts = { ...globalOpts, ...perModelOpts };

              const seedVal = mergedOpts.seed;
              const rawThink = getOllamaParam(thinksMap, modelId);
              const thinkLabel =
                rawThink === true || rawThink === "true"
                  ? "on"
                  : rawThink === false || rawThink === "false"
                  ? "off"
                  : rawThink != null
                  ? String(rawThink)
                  : null;

              const extras: string[] = [];
              if (thinkLabel) extras.push(`thinking=${thinkLabel}`);
              if (mergedOpts.num_predict != null) extras.push(`num_predict=${mergedOpts.num_predict}`);
              if (mergedOpts.top_k != null) extras.push(`top_k=${mergedOpts.top_k}`);
              if (mergedOpts.top_p != null) extras.push(`top_p=${mergedOpts.top_p}`);
              if (Array.isArray(mergedOpts.stop) && mergedOpts.stop.length > 0) {
                extras.push(`stop=[${mergedOpts.stop.join(", ")}]`);
              }

              return (
                <tr key={modelId} className="hover:bg-muted/20">
                  <td className="py-1.5 pr-4 font-mono font-semibold text-foreground whitespace-nowrap">
                    {shortName}
                  </td>
                  <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                    <span className={isTempDef ? "text-muted-foreground" : "text-foreground font-semibold"}>
                      {tempVal.toFixed(2)}
                    </span>
                    {isTempDef && (
                      <span className="ml-1 text-[10px] text-muted-foreground/80">(def)</span>
                    )}
                  </td>
                  <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                    <span className={isRepeatDef ? "text-muted-foreground" : "text-foreground font-semibold"}>
                      {repeatVal.toFixed(2)}
                    </span>
                    {isRepeatDef && (
                      <span className="ml-1 text-[10px] text-muted-foreground/80">(def)</span>
                    )}
                  </td>
                  <td className="py-1.5 px-3 font-mono whitespace-nowrap">
                    {seedVal != null && seedVal !== "" ? (
                      <span className="text-foreground font-semibold">{String(seedVal)}</span>
                    ) : (
                      <span className="text-muted-foreground">Auto</span>
                    )}
                  </td>
                  <td className="py-1.5 pl-3 font-mono text-[10px] text-muted-foreground">
                    {extras.length > 0 ? (
                      <div className="flex flex-wrap gap-1">
                        {extras.map((ex) => (
                          <Badge
                            key={ex}
                            variant="outline"
                            className="text-[10px] font-mono bg-background border-border px-1.5 py-0 gap-1"
                          >
                            {ex.startsWith("thinking=") && <Brain className="w-2.5 h-2.5 text-purple-500" />}
                            {ex}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span>—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
};
