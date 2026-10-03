import React, {
  useEffect,
  useMemo,
  useState,
  Component,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  Leaf,
  Maximize2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Settings2,
  Volume2,
  X,
} from "lucide-react";
import Scene from "./Scene";
import { createSimulation, runSummary, type Settings } from "./engine";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-800.css";
import "./style.css";
class SceneBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div className="scene-error">
        <h2>The scene could not load</h2>
        <p>
          This view needs WebGL. Try a browser with hardware acceleration
          enabled.
        </p>
        <button onClick={() => location.reload()}>Reload scene</button>
      </div>
    ) : (
      this.props.children
    );
  }
}
const foodNames = ["Beans", "Rice", "Greens"];
const conversations = [
  [
    "Maya",
    "Leo",
    "The smaller rice portion works for me. I can always go back for more.",
    "Same. I’d rather finish my tray than throw out a side.",
  ],
  [
    "Sam",
    "Priya",
    "I like the beans, but I picked up more than I needed.",
    "Next time I’ll start with a smaller serving too.",
  ],
  [
    "Alex",
    "Jo",
    "The greens are good today. Did you try them?",
    "Yes! I’d choose this over an extra scoop of rice.",
  ],
  [
    "Nora",
    "Eli",
    "It’s helpful to see what comes back on the trays.",
    "It makes trying a different menu feel more concrete.",
  ],
];
function fittedZoom() {
  const width = window.innerWidth;
  const sceneWidth =
    width <= 760
      ? width * 0.9
      : width * 0.9 - (width > 1450 ? 340 : width <= 1000 ? 280 : 310);
  return Math.min(43, Math.max(12, sceneWidth / 21));
}
function App() {
  const [settings, setSettings] = useState<Settings>({
    seed: 42,
    population: 30,
    menu: "baseline",
    layout: "classic",
  });
  const [draft, setDraft] = useState(settings),
    [runId, setRunId] = useState(0),
    [running, setRunning] = useState(true),
    [speed, setSpeed] = useState(2),
    [selected, setSelected] = useState<number | null>(null),
    [configure, setConfigure] = useState(false),
    [interactive, setInteractive] = useState(false),
    [quality, setQuality] = useState(true),
    [cameraReset, setCameraReset] = useState(0),
    [zoom, setZoom] = useState(38),
    [help, setHelp] = useState(false),
    [speaking, setSpeaking] = useState(false);
  const simulation = useMemo(
    () => createSimulation(settings),
    [settings, runId],
  );
  const [summary, setSummary] = useState(() => runSummary(simulation)),
    [time, setTime] = useState(0);
  useEffect(() => {
    setSummary(runSummary(simulation));
    setTime(0);
    const id = setInterval(() => {
      setSummary(runSummary(simulation));
      setTime(simulation.time);
    }, 200);
    return () => clearInterval(id);
  }, [simulation]);
  useEffect(() => {
    if (summary.finished) setRunning(false);
  }, [summary.finished]);
  useEffect(() => {
    const onResize = () => setZoom(fittedZoom());
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);
  useEffect(() => {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }, [selected]);
  const restart = () => {
    setRunId((n) => n + 1);
    setRunning(true);
    setSelected(null);
  };
  const chooseMenu = (menu: Settings["menu"]) => {
    setSettings((s) => ({ ...s, menu }));
    setRunning(true);
    setSelected(null);
  };
  const speak = () => {
    if (!("speechSynthesis" in window)) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const c = conversations[selected!];
    const utterance = new SpeechSynthesisUtterance(
      `${c[0]} says: ${c[2]} ${c[1]} says: ${c[3]}`,
    );
    utterance.rate = 0.95;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };
  const minutes = Math.floor(time / 60),
    seconds = Math.floor(time % 60);
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Traycer home">
          <span className="brand-icon">
            <Leaf size={21} />
          </span>
          traycer<span className="brand-dot">.</span>
        </a>
        <div className="breadcrumb">
          <span>Workspace</span>
          <span>/</span>
          <strong>Service simulation</strong>
        </div>
        <span className="demo-label">CAFETERIA DEMO</span>
        <button
          className="help-button icon-button"
          aria-label="About this simulation"
          onClick={() => setHelp(!help)}
        >
          <CircleHelp size={19} />
        </button>
      </header>
      <main>
        <section className="page-heading">
          <div>
            <div className="eyebrow">
              <span /> PLAN THE NEXT SERVICE
            </div>
            <h1>
              A little less waste.
              <br className="mobile-break" /> A better next meal.
            </h1>
            <p>
              Explore how small menu changes could shape a cafeteria service.
            </p>
          </div>
          <button
            className="configure-button"
            onClick={() => {
              setDraft(settings);
              setConfigure(true);
            }}
          >
            <Settings2 size={16} /> Configure scenario
          </button>
        </section>
        <section className="workspace">
          <div className="scene-column">
            <div className="scene-topline">
              <div className="scene-title">
                <span className="live-dot" />{" "}
                {summary.finished
                  ? "Service complete"
                  : running
                    ? "Service in motion"
                    : "Service paused"}
                <span className="scene-tag">SIMULATED</span>
              </div>
              <div className="scene-time">
                {String(minutes).padStart(2, "0")}:
                {String(seconds).padStart(2, "0")} <span>elapsed</span>
              </div>
            </div>
            <div className="scene-stage">
              <SceneBoundary>
                <Scene
                  simulation={simulation}
                  running={running}
                  speed={speed}
                  selected={selected}
                  select={setSelected}
                  quality={quality}
                  interactive={interactive}
                  resetToken={cameraReset}
                  zoom={zoom}
                />
              </SceneBoundary>
              <div className="scene-note">
                <span className="note-dot" /> A live view of your scenario
              </div>
              <div className="view-controls">
                <button
                  className={interactive ? "active" : ""}
                  onClick={() => setInteractive(!interactive)}
                >
                  <Maximize2 size={14} />
                  {interactive ? "Pan & zoom on" : "Explore view"}
                </button>
                <button
                  className="icon-button"
                  aria-label="Zoom out"
                  onClick={() => setZoom((z) => Math.max(12, z - 5))}
                >
                  <Minus size={16} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Zoom in"
                  onClick={() => setZoom((z) => Math.min(100, z + 5))}
                >
                  <Plus size={16} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Reset camera"
                  onClick={() => {
                    setZoom(fittedZoom());
                    setCameraReset((n) => n + 1);
                  }}
                >
                  <RotateCcw size={15} />
                </button>
              </div>
              {selected !== null && (
                <aside className="conversation">
                  <button
                    className="close icon-button"
                    aria-label="Close conversation"
                    onClick={() => setSelected(null)}
                  >
                    <X size={16} />
                  </button>
                  <div className="eyebrow">
                    TABLE TALK · GROUP {selected + 1}
                  </div>
                  <h3>
                    {conversations[selected][0]} & {conversations[selected][1]}
                  </h3>
                  <p>
                    <strong>{conversations[selected][0]}</strong>{" "}
                    {conversations[selected][2]}
                  </p>
                  <p>
                    <strong>{conversations[selected][1]}</strong>{" "}
                    {conversations[selected][3]}
                  </p>
                  <button
                    className="audio-button"
                    onClick={speak}
                    disabled={!("speechSynthesis" in window)}
                  >
                    <Volume2 size={15} />
                    {speaking ? "Stop playback" : "Play conversation"}
                  </button>
                  <small>
                    Fictional transcript · browser voice preview
                    <br />
                    ElevenLabs integration pending
                  </small>
                </aside>
              )}
            </div>
            <div className="playback">
              <button
                className="play-button"
                aria-label={running ? "Pause simulation" : "Resume simulation"}
                onClick={() =>
                  summary.finished ? restart() : setRunning(!running)
                }
              >
                {running ? (
                  <Pause size={17} fill="currentColor" />
                ) : (
                  <Play size={17} fill="currentColor" />
                )}
              </button>
              <div className="progress-area">
                <div className="progress-label">
                  <strong>
                    {summary.finished
                      ? "All trays returned"
                      : "A cafeteria service"}
                  </strong>
                  <span>
                    {summary.returned} / {settings.population} trays returned
                  </span>
                </div>
                <div className="progress-track">
                  <span
                    style={{
                      width: `${(summary.returned / settings.population) * 100}%`,
                    }}
                  />
                </div>
              </div>
              <button
                className="speed-button"
                onClick={() => setSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
                aria-label="Change simulation speed"
              >
                {speed}× <ChevronDown size={13} />
              </button>
              <button
                className="icon-button restart-button"
                aria-label="Restart scenario"
                onClick={restart}
              >
                <RotateCcw size={17} />
              </button>
            </div>
          </div>
          <aside className="sidebar">
            <div className="panel-heading">
              <span className="eyebrow">YOUR SCENARIO</span>
              <span className="seed">SEED {settings.seed}</span>
            </div>
            <h2>
              Small changes.
              <br />
              See what follows.
            </h2>
            <p className="sidebar-description">
              Compare two menus with the same diner preferences and arrival
              pattern.
            </p>
            <div className="menu-tabs">
              <button
                className={settings.menu === "baseline" ? "selected" : ""}
                onClick={() => chooseMenu("baseline")}
              >
                Baseline
              </button>
              <button
                className={settings.menu === "proposed" ? "selected" : ""}
                onClick={() => chooseMenu("proposed")}
              >
                Proposed menu
              </button>
            </div>
            <div className="menu-card">
              <div className="menu-card-icon">
                <Leaf size={19} />
              </div>
              <div>
                <strong>
                  {settings.menu === "baseline"
                    ? "The everyday menu"
                    : "A more mindful portion"}
                </strong>
                <span>
                  {settings.menu === "baseline"
                    ? "Standard portions · three sides"
                    : "Smaller portions · same three sides"}
                </span>
              </div>
            </div>
            <div className="metrics">
              <div className="metric">
                <span>Estimated simulated waste</span>
                <strong>
                  {(summary.waste / 1000).toFixed(2)} <small>kg</small>
                </strong>
                <div className="metric-detail">
                  <ArrowDownRight size={14} />
                  {summary.returned
                    ? `${summary.percent}% of returned trays’ served mass`
                    : "Waiting for the first tray return"}
                </div>
              </div>
              <div className="metric-pair">
                <div>
                  <span>In the cafeteria</span>
                  <strong>
                    {summary.active}
                    <small> diners</small>
                  </strong>
                </div>
                <div>
                  <span>Trays returned</span>
                  <strong>
                    {summary.returned}
                    <small> / {settings.population}</small>
                  </strong>
                </div>
              </div>
            </div>
            <div className="breakdown-heading">
              <h3>What comes back</h3>
              <span>EST. MASS</span>
            </div>
            <div className="food-list">
              {foodNames.map((name, i) => (
                <div className="food-row" key={name}>
                  <span className={`food-dot food-${i}`} />
                  <div className="food-data">
                    <div>
                      <span>{name}</span>
                      <strong>
                        {summary.byFood[i]} <small>g</small>
                      </strong>
                    </div>
                    <div className="food-track">
                      <span
                        className={`fill-${i}`}
                        style={{
                          width: `${summary.waste ? (summary.byFood[i] / summary.waste) * 100 : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="assumptions">
              <span className="assumption-icon">
                <CircleHelp size={16} />
              </span>
              <p>
                <strong>A scenario, not a prediction.</strong> Behavior and
                waste rates are fictional assumptions. Proposed portions are 250
                g versus 320 g, adjusted by appetite, with a 35% lower assumed
                leftover fraction.
              </p>
            </div>
          </aside>
        </section>
        <section className="below-scene">
          <div>
            <span className="legend-dot" />
            <p>
              <strong>Follow the journey</strong>
              <span>
                Enter → choose food → find a seat → eat → return a tray
              </span>
            </p>
          </div>
          <div>
            <span className="people-symbol">● ●</span>
            <p>
              <strong>There’s a story at every table</strong>
              <span>Click a character to hear a fictional conversation.</span>
            </p>
          </div>
          <button onClick={() => setQuality((q) => !q)}>
            Graphics: {quality ? "high" : "low"} <ChevronDown size={13} />
          </button>
        </section>
        <footer>
          <span>TRAYCER / SERVICE LAB</span>
          <span>
            Simulated results are kept separate from observed camera data.
          </span>
          <span>
            Prototype 01 <ArrowUpRight size={12} />
          </span>
        </footer>
      </main>
      {help && (
        <div className="help-popover">
          <h3>Explore the next service</h3>
          <p>
            This prototype runs entirely in your browser. Both menus use the
            same seed and fictional diner inputs. Switching menus starts a new
            run.
          </p>
          <p>
            Enable “Explore view” to drag and use wheel or pinch to zoom. Camera
            buttons always work. Click a character for a conversation.
          </p>
          <button onClick={() => setHelp(false)}>Got it</button>
        </div>
      )}
      {configure && (
        <div className="modal-backdrop" onClick={() => setConfigure(false)}>
          <form
            className="modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              setSettings({ ...draft });
              setRunId((n) => n + 1);
              setRunning(true);
              setSelected(null);
              setConfigure(false);
            }}
          >
            <button
              className="close icon-button"
              type="button"
              aria-label="Close configuration"
              onClick={() => setConfigure(false)}
            >
              <X size={19} />
            </button>
            <div className="eyebrow">MAKE IT YOUR SCENARIO</div>
            <h2>Configure service</h2>
            <p>Changes start a fresh, repeatable simulation.</p>
            <label>
              Diners{" "}
              <input
                type="number"
                min={1}
                max={60}
                required
                value={draft.population}
                onChange={(e) =>
                  setDraft((s) => ({
                    ...s,
                    population: Number(e.target.value),
                  }))
                }
              />
            </label>
            <label>
              Random seed{" "}
              <input
                type="number"
                min={0}
                max={2147483647}
                required
                value={draft.seed}
                onChange={(e) =>
                  setDraft((s) => ({ ...s, seed: Number(e.target.value) }))
                }
              />
            </label>
            <label>
              Room layout
              <select
                value={draft.layout}
                onChange={(e) =>
                  setDraft((s) => ({
                    ...s,
                    layout: e.target.value as Settings["layout"],
                  }))
                }
              >
                <option value="classic">Classic · four tables</option>
                <option value="communal">Open floor · three tables</option>
              </select>
            </label>
            <label>
              Menu
              <select
                value={draft.menu}
                onChange={(e) =>
                  setDraft((s) => ({
                    ...s,
                    menu: e.target.value as Settings["menu"],
                  }))
                }
              >
                <option value="baseline">Baseline · standard portions</option>
                <option value="proposed">Proposed · smaller portions</option>
              </select>
            </label>
            <button className="submit-button" type="submit">
              Start scenario <ArrowUpRight size={16} />
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
