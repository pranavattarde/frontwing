import { Lettering } from "@/components/studio/Lettering";
import { recoverTurn } from "@/lib/api";
import { useState, useRef, useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import "@/styles/analysis-desk.css";
import { MarkdownContent } from "@/components/MarkdownContent";
import { StrategyReportCard } from "@/components/StrategyReportCard";
import { WhatIfSimulationCard } from "@/components/WhatIfSimulationCard";
import { TyreStudio } from "@/components/tyre-studio/TyreStudio";
import { submitStrategyQuery, fetchInvestigationById } from "@/lib/api";
import { generateId } from "@/lib/utils";
import "./pit-wall.css";

const PRESET_QUERIES = [
  {
    category: "Race analysis",
    queries: [
      "Why did Verstappen finish P2 at the 2024 Dutch GP?",
      "What went wrong with Leclerc's strategy at the 2024 British GP?",
      "How did Russell’s tyre strategy compare with his teammate at Miami?"
    ]
  },
  {
    category: "Pit scenarios",
    queries: [
      "What if Piastri pitted on lap 18 on hard tires at the 2024 Qatar GP?",
      "What if Hamilton pitted 5 laps earlier at the 2024 Dutch GP?",
      "What if Verstappen had switched to hard tyres at the Dutch GP?"
    ]
  }
];

export function StrategyEngineer() {
  const [searchParams, setSearchParams] = useSearchParams();
  const paramId = searchParams.get("id");
  return <StrategyThread key={paramId || "new"} paramId={paramId} setSearchParams={setSearchParams} />;
}

function StrategyThread({ paramId, setSearchParams }) {
  const [presetGroup, setPresetGroup] = useState(0);
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);

  const [conversationId, setConversationId] = useState(() => `strat-conv-${generateId()}`);
  const [chatHistory, setChatHistory] = useState([]);
  const [activeContext, setActiveContext] = useState({});
  const [question, setQuestion] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [error, setError] = useState(null);

  const answerRef = useRef(null);
  const inputRef = useRef(null);

  // Restore history from paramId (?id=...)
  useEffect(() => {
    if (!paramId) return;
    let isMounted = true;
    const controller = new AbortController();
    async function loadThread() {
      setIsLoading(true);
      setError(null);
      try {
        const pending = await recoverTurn("strategy", paramId, controller.signal);
        if (pending) {
          const answer = await submitStrategyQuery(pending.question, paramId, pending.context, controller.signal);
          if (!isMounted) return;
          if (answer.id && answer.id !== paramId) { setSearchParams({ id: answer.id }, { replace: true }); return; }
        }
        const remoteItem = await fetchInvestigationById(paramId, controller.signal);
        if (remoteItem && isMounted) {
          setConversationId(remoteItem.conversation_id || remoteItem.id);
          if (remoteItem.turns && Array.isArray(remoteItem.turns) && remoteItem.turns.length > 0) {
            const restored = remoteItem.turns.map((t, idx) => ({
              id: `turn-${t.id || idx}`,
              question: t.question,
              response: t.response || remoteItem.ai_response,
              timestamp: t.timestamp ? new Date(t.timestamp).getTime() : Date.now()
            }));
            setChatHistory(restored);
            const latestTurn = remoteItem.turns[remoteItem.turns.length - 1];
            const latestResp = latestTurn.response || remoteItem.ai_response;
            if (latestResp) {
              setActiveContext({
                driver_id: latestResp.driver_id,
                driver_name: latestResp.driver_name,
                session_id: latestResp.session_id,
                grand_prix: latestResp.grand_prix,
                season: latestResp.season,
                query_type: latestResp.query_type
              });
            }
          } else if (remoteItem.ai_response) {
            setChatHistory([{
              id: `turn-${remoteItem.id}`,
              question: remoteItem.question,
              response: remoteItem.ai_response,
              timestamp: new Date(remoteItem.timestamp).getTime()
            }]);
            const resp = remoteItem.ai_response;
            setActiveContext({
              driver_id: resp.driver_id,
              driver_name: resp.driver_name,
              session_id: resp.session_id,
              grand_prix: resp.grand_prix,
              season: resp.season,
              query_type: resp.query_type
            });
          }
        }
      } catch (err) {
        if (!isMounted) return;
        setError(err.message || "The saved strategy could not be opened.");
        console.warn("[StrategyEngineer] Failed to load history thread:", err);
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }
    loadThread();
    return () => { isMounted = false; controller.abort(); };
  }, [paramId, setSearchParams]);

  useEffect(() => {
    if (submittedQuery && chatHistory.length) answerRef.current?.focus({ preventScroll: true });
  }, [chatHistory, submittedQuery]);

  const handleNewChat = () => {
    active.current?.abort();
    setIsLoading(false);
    setSearchParams({}, { replace: true });
    setConversationId(`strat-conv-${generateId()}`);
    setChatHistory([]);
    setActiveContext({});
    setQuestion("");
    setSubmittedQuery("");
    setError(null);
    inputRef.current?.focus();
  };

  const handleExecuteQuery = async (queryText) => {
    const textToSubmit = (queryText || question || "").trim();
    if (!textToSubmit || isLoading) return;

    if (!localStorage.getItem("frontwing_token")) {
      window.dispatchEvent(new CustomEvent("frontwing-open-auth-modal"));
      return;
    }
    setIsLoading(true);
    setSubmittedQuery(textToSubmit);
    setError(null);
    setQuestion("");

    const isFirstTurn = chatHistory.length === 0 && !paramId;
    const currentConvId = paramId || conversationId;
    if (!paramId) window.history.replaceState(window.history.state, "", "?id=" + encodeURIComponent(currentConvId));
    const currentContext = { ...activeContext };
    const tempChatId = currentConvId || generateId();

    // Only dispatch frontwing-chat-created on the FIRST turn of a brand-new conversation thread
    if (isFirstTurn) {
      window.dispatchEvent(
        new CustomEvent("frontwing-chat-created", {
          detail: {
            id: tempChatId,
            question: textToSubmit,
            display_title: textToSubmit,
            timestamp: new Date().toISOString(),
            session: currentContext.grand_prix || "Strategy",
            pinned: false,
            group_id: null
          }
        })
      );
    }

    try {
      const controller = new AbortController();
      active.current = controller;
      const data = await submitStrategyQuery(textToSubmit, currentConvId, currentContext, controller.signal);
      if (controller.signal.aborted) return;

      // Real-time sidebar update: sync with real backend ID
      if (data && data.id) {
        if (isFirstTurn) {
          setSearchParams({ id: data.id }, { replace: true });
        }
        window.dispatchEvent(
          new CustomEvent("frontwing-chat-synced", {
            detail: {
              tempId: tempChatId,
              realItem: {
                id: data.id,
                question: chatHistory.length > 0 ? chatHistory[0].question : textToSubmit,
                display_title: chatHistory.length > 0 ? chatHistory[0].question : textToSubmit,
                timestamp: new Date().toISOString(),
                session: data.grand_prix || currentContext.grand_prix || "Strategy",
                pinned: false,
                group_id: null
              }
            }
          })
        );
      }
      
      const newTurn = {
        id: `turn-${Date.now()}-${generateId()}`,
        question: textToSubmit,
        response: data,
        timestamp: Date.now()
      };

      setChatHistory((prev) => [...prev, newTurn]);

      // Update active thread context from latest response
      if (data && (data.status === "success" || data.needs_clarification)) {
        setActiveContext((prev) => ({
          ...prev,
          driver_id: data.driver_id || prev.driver_id,
          driver_name: data.driver_name || prev.driver_name,
          session_id: data.session_id || prev.session_id,
          grand_prix: data.grand_prix || prev.grand_prix,
          season: data.season || prev.season,
          query_type: data.query_type || prev.query_type
        }));
      }
    } catch (err) {
      if (err.name === "AbortError") return;
      console.error("[StrategyEngineer] Query error:", err);
      setQuestion(textToSubmit);
      setError(err.message || "This strategy could not be analysed. Your question is ready to retry.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmitForm = (e) => {
    e.preventDefault();
    handleExecuteQuery(question);
  };

  // Generate dynamic contextual follow-up suggestions based on active context
  const getContextualSuggestions = () => {
    if (!activeContext.driver_name) return [];
    const drv = activeContext.driver_name;
    const gp = activeContext.grand_prix ? `at ${activeContext.grand_prix}` : "";
    return [
      `What if ${drv} pitted 3 laps earlier ${gp}?`,
      `What if he pitted on lap 18 on hard tires?`,
      `What if ${drv} switched to softs for the final stint?`,
      `What if he pitted 5 laps later instead?`
    ];
  };

  const selectQuestion = (text) => {
    setQuestion(text);
    inputRef.current?.focus();
  };
  const hasTurns = chatHistory.length > 0;
  const suggestions = getContextualSuggestions();

  return (
    <main className="analysis-desk strategy-desk">
      <header className={hasTurns ? "desk-hero is-thread" : "desk-hero"}>
        <div>
          <p className="desk-rubric"><b>03</b> / Pit wall</p>
          <h1><Lettering>Strategy</Lettering> <em><Lettering delay={80}>Engineer.</Lettering></em></h1>
          {!hasTurns && <p className="desk-dek">Change the pit lap or tyre compound and compare the projection with the actual finish.</p>}
          {!hasTurns && <Link className="pit-link" to="/strategy/latest">Model the latest race <span aria-hidden="true">↗</span></Link>}
          {!hasTurns && <Link className="pit-link" to="/strategy/latest?challenge=1">Play the pit wall challenge</Link>}
        </div>
        {!hasTurns && <TyreStudio />}
        {hasTurns && <button className="desk-secondary" onClick={handleNewChat} disabled={isLoading}>New strategy</button>}
      </header>
      {hasTurns && (
        <section className="desk-turns" aria-label="Strategy reports">
          {chatHistory.map((turn, idx) => {
            const response = turn.response || {};
            const report = response.query_type === "strategy_analysis" && response.strategy_report;
            const simulation = response.query_type === "strategy_whatif" && response.whatif_simulation;
            return <article className="desk-turn" key={turn.id}>
              <header>
                <p className="desk-rubric">Strategy question {String(idx + 1).padStart(2, "0")}</p>
                <h2 tabIndex={-1} ref={idx === chatHistory.length - 1 ? answerRef : null}>{turn.question}</h2>
                <p className="desk-meta">{[response.driver_name, response.grand_prix, response.season].filter(Boolean).join(" / ")}</p>
              </header>
              {report && <StrategyReportCard report={report} driverName={response.driver_name} grandPrix={response.grand_prix} season={response.season} latencyMs={response.latency_ms}/>}
              {simulation && <WhatIfSimulationCard simulation={simulation} sessionId={response.session_id} driverName={response.driver_name} grandPrix={response.grand_prix} season={response.season} latencyMs={response.latency_ms}/>}
              {!report && !simulation && <div className="desk-notice" role="status"><MarkdownContent content={response.message || response.final_answer || response.executive_summary || response.error || "The service returned no report for this question."}/></div>}
            </article>;
          })}
        </section>
      )}
      {isLoading && <div role="status" className="desk-notice desk-loading"><strong>{submittedQuery ? "Preparing your strategy report…" : "Opening your strategy…"}</strong><p>{submittedQuery || "Reading saved race evidence."}</p></div>}
      {error && <div role="alert" className="desk-notice"><strong>Strategy unavailable</strong><p>{error}</p></div>}
      <div className="strategy-station">
        <form onSubmit={handleSubmitForm} className="desk-form">
          <h2><label htmlFor="strategy-question"><Lettering>{hasTurns ? "Follow up." : "Your pit call."}</Lettering></label></h2>
          <textarea ref={inputRef} aria-label="Strategy question" id="strategy-question" rows="3" value={question} onChange={event=>setQuestion(event.target.value)} disabled={isLoading}
            placeholder={hasTurns ? "What if he boxed two laps earlier?" : "Which driver, race and strategy would you like to investigate?"}
            onKeyDown={event=>{if (event.key==="Enter" && (event.ctrlKey || event.metaKey)) {event.preventDefault();handleExecuteQuery(question);}}}/>
          <div className="desk-form-actions"><button type="submit" className="desk-primary" disabled={isLoading || !question.trim()}>{isLoading ? "Analysing…" : <Lettering>Analyse strategy</Lettering>}</button>
            <span className="desk-meta">{hasTurns && activeContext.driver_name ? activeContext.driver_name : "Ctrl / ⌘ + Enter"}</span></div>
        </form>
        <section className="desk-scenarios" aria-label="Suggested questions">
          <h2><Lettering>{hasTurns && suggestions.length ? "Follow-up questions" : "Starting scenarios"}</Lettering></h2>
          {(!hasTurns || !suggestions.length) && <div className="desk-tabs" role="group" aria-label="Scenario type">{PRESET_QUERIES.map((item,i)=><button key={item.category} type="button" aria-pressed={i===presetGroup} onClick={()=>setPresetGroup(i)}>{item.category}</button>)}</div>}
          <div className="desk-options" key={hasTurns ? "followups" : presetGroup}>{(hasTurns && suggestions.length ? suggestions : PRESET_QUERIES[presetGroup].queries).map((text,i)=><button key={text} type="button" disabled={isLoading} onClick={()=>selectQuestion(text)}><b aria-hidden="true">0{i+1}</b>{text}</button>)}</div>
        </section>
      </div>
    </main>
  );
}
