import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { StrategyTelemetryComparison } from "./StrategyTelemetryComparison";

import { StopForecast } from "./RaceEvidence";

export function WhatIfSimulationCard({ sessionId, simulation, driverName, grandPrix, season, latencyMs }) {
  if (!simulation) return null;

  // Unmodeled physical variable limitation
  if (simulation.is_modeled === false) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded border border-accent-danger/40 bg-surface-base p-6 shadow-sm"
      >
        <div className="flex items-center gap-2 mb-3">
          <span className="px-2 py-0.5 text-xs font-mono font-bold bg-text-primary text-surface-canvas rounded-sm">
            ! Simulation Boundary
          </span>
          <span className="text-xs font-mono text-text-muted">
            Unmodeled Variable Detected
          </span>
        </div>

        <h3 className="text-base font-bold text-text-primary font-mono mb-2">
          Variable Not Supported: <span className="text-accent-danger font-mono">"{simulation.unmodeled_variable}"</span>
        </h3>

        <p className="text-sm text-text-secondary leading-relaxed mb-4">
          {simulation.message}
        </p>

        <div className="p-3 bg-surface-raised border border-border-subtle rounded">
          <span className="text-xs font-mono text-text-muted block mb-1">
            What can be simulated:
          </span>
          <ul className="text-xs font-mono text-text-secondary space-y-1">
            <li>• <strong className="text-text-primary">Pit Stop Timing:</strong> What if driver X pitted on lap N?</li>
            <li>• <strong className="text-text-primary">Relative Pit Window:</strong> What if driver X pitted 5 laps earlier/later?</li>
            <li>• <strong className="text-text-primary">Compound Choice:</strong> What if driver X switched to Softs/Mediums/Hards?</li>
          </ul>
        </div>
      </motion.div>
    );
  }

  const {
    original_scenario = {},
    simulated_scenario = {},
    analysis_summary = ""
  } = simulation;

  const netDelta = simulated_scenario.net_time_delta_s;
  const netDeltaSign = netDelta >= 0 ? "+" : "";
  const posChange = simulated_scenario.position_change;
  const posChangeStr = posChange == null ? "N/A" : posChange > 0 ? `+${posChange}` : `${posChange}`;

  const getCompoundColor = (compound) => {
    const c = String(compound || "").toUpperCase();
    if (c.includes("SOFT")) return "bg-accent-danger/15 text-accent-danger border-accent-danger/30";
    if (c.includes("MEDIUM")) return "bg-timing-yellow/15 text-timing-yellow border-timing-yellow/30";
    if (c.includes("HARD")) return "bg-surface-raised text-text-primary border-border-medium";
    if (c.includes("INTER")) return "bg-timing-green/15 text-timing-green border-timing-green/30";
    if (c.includes("WET")) return "bg-surface-raised text-tyre-wet border-tyre-wet";
    return "bg-surface-raised text-text-muted border-border-subtle";
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6"
    >
      {/* Simulation Header */}
      <div className="rounded border border-border-subtle bg-surface-base p-5 relative overflow-hidden shadow-sm">
        <div className="absolute top-0 left-0 right-0 h-1 bg-accent-primary" />
        
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 text-xs font-mono font-bold tracking-wider uppercase bg-text-primary text-surface-canvas rounded-sm">
              Counterfactual Simulation
            </span>
            <span className="text-xs font-mono text-text-muted">
              {season} {grandPrix} • {driverName}
            </span>
          </div>
          {latencyMs && (
            <span className="text-xs font-mono text-text-muted type-tabular">
              Computed in {latencyMs}ms
            </span>
          )}
        </div>

        {/* Before vs After Split View */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4 type-tabular">
          {/* Baseline / Actual Scenario */}
          <div className="p-4 bg-surface-raised border border-border-subtle rounded">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono font-bold text-text-muted tracking-wider">
                Original Race Outcome
              </span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-surface-base border border-border-subtle text-text-muted">
                Actual
              </span>
            </div>
            
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-mono text-text-muted">Finish Position:</span>
                <span className="text-2xl font-mono font-bold text-text-primary">
                  P{original_scenario.finish_position ?? "N/A"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-text-muted">Actual Pit Stop:</span>
                <span className="text-sm font-mono font-bold text-text-primary">
                  Lap {original_scenario.pit_lap ?? "N/A"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-text-muted">Tyre Compound:</span>
                <span className={cn("px-2 py-0.5 text-xs font-mono font-bold border rounded", getCompoundColor(original_scenario.compound))}>
                  {original_scenario.compound || "N/A"}
                </span>
              </div>
            </div>
          </div>

          {/* Simulated / Counterfactual Scenario */}
          <div className="p-4 bg-surface-raised border border-border-medium rounded relative overflow-hidden">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-mono font-bold text-accent-primary tracking-wider">
                Simulated Counterfactual
              </span>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-text-primary text-surface-canvas font-bold">
                Simulated
              </span>
            </div>
            
            <div className="space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-mono text-text-muted">Projected Finish:</span>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-mono font-bold text-accent-primary">
                    P{simulated_scenario.finish_position ?? "N/A"}
                  </span>
                  <span className={cn(
                    "text-xs font-mono font-bold",
                    posChange > 0 ? "text-timing-green" : posChange < 0 ? "text-accent-danger" : "text-text-muted"
                  )}>
                    ({posChangeStr} places)
                  </span>
                </div>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-text-muted">Simulated Pit Stop:</span>
                <span className="text-sm font-mono font-bold text-text-primary">
                  Lap {simulated_scenario.simulated_pit_lap ?? "N/A"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono text-text-muted">Target Compound:</span>
                <span className={cn("px-2 py-0.5 text-xs font-mono font-bold border rounded", getCompoundColor(simulated_scenario.target_compound))}>
                  {simulated_scenario.target_compound || "N/A"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Net Time Delta Callout */}
        <div className="p-4 rounded bg-surface-base border border-border-subtle flex flex-wrap items-center justify-between gap-4 mb-4 type-tabular">
          <div>
            <span className="text-xs font-mono text-text-muted uppercase block">
              Net Race Time Delta
            </span>
            <span className={cn(
              "text-2xl font-mono font-bold",
              netDelta == null ? "text-text-muted" : netDelta >= 0 ? "text-timing-green" : "text-accent-danger"
            )}>
              {netDelta == null ? "N/A" : `${netDeltaSign}${netDelta}s ${netDelta >= 0 ? "Time gained" : "Time lost"}`}
            </span>
          </div>

          {/* Physics trade-off breakdown */}
          <div className="flex flex-wrap gap-2 text-xs font-mono">
            <div className="px-3 py-1.5 rounded bg-surface-raised border border-border-subtle">
              <span className="text-text-muted block text-xs">Undercut Gain</span>
              <span className="font-bold text-text-primary">{simulated_scenario.undercut_gain_s == null ? "N/A" : simulated_scenario.undercut_gain_s + "s"}</span>
            </div>
            <div className="px-3 py-1.5 rounded bg-surface-raised border border-border-subtle">
              <span className="text-text-muted block text-xs">Traffic Loss</span>
              <span className="font-bold text-text-primary">{simulated_scenario.traffic_loss_s == null ? "N/A" : simulated_scenario.traffic_loss_s + "s"}</span>
            </div>
            <div className="px-3 py-1.5 rounded bg-surface-raised border border-border-subtle">
              <span className="text-text-muted block text-xs">Pit Lane Loss</span>
              <span className="font-bold text-text-primary">{simulated_scenario.pit_loss_s == null ? "N/A" : simulated_scenario.pit_loss_s + "s"}</span>
            </div>
          </div>
        </div>

        {sessionId && simulation.driver_id && simulated_scenario.pit_lap && <section className="ev-strategy">
          <h3>Gap forecast after the stop</h3><StopForecast sessionId={sessionId} driver={simulation.driver_id} pit={simulated_scenario.pit_lap}/>
        </section>}
        {/* Analytical Explanation */}
        <p className="text-sm text-text-secondary leading-relaxed border-t border-border-subtle pt-4">
          {analysis_summary}
        </p>

        {/* Telemetry Comparison & Side-by-Side Key Numbers Table */}
        {simulation.telemetry_comparison && (
          <div className="mt-5 pt-4 border-t border-border-subtle">
            <StrategyTelemetryComparison
              comparison={simulation.telemetry_comparison}
              mode="whatif"
            />
          </div>
        )}
      </div>
    </motion.div>
  );
}
