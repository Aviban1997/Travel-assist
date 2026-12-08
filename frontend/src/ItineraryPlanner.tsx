import { useState, type FormEvent } from "react";
import { api } from "./api";
import type { DraftStop, Trip } from "./types";

const prettyDate = (date: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));

export function ItineraryPlanner({ trip, onSaved }: { trip: Trip; onSaved: (added: number, skipped: number) => void }) {
  const [open, setOpen] = useState(false);
  const [preferences, setPreferences] = useState("");
  const [draft, setDraft] = useState<DraftStop[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState<"draft" | "save" | null>(null);
  const [error, setError] = useState("");
  const hasDates = Boolean(trip.startDate && trip.endDate);
  const days = hasDates ? (Date.parse(trip.endDate!) - Date.parse(trip.startDate!)) / 86_400_000 + 1 : 0;
  const canGenerate = days >= 1 && days <= 14;

  async function generate(event: FormEvent) {
    event.preventDefault();
    if (busy || !canGenerate) return;
    setBusy("draft");
    setError("");
    try {
      const { items } = await api.draftItinerary(trip.id, preferences);
      setDraft(items);
      setSelected(items.map((_, index) => index));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not generate an itinerary.");
    } finally {
      setBusy(null);
    }
  }

  async function save() {
    if (busy || !selected.length) return;
    setBusy("save");
    setError("");
    try {
      const result = await api.saveItinerary(trip.id, draft.filter((_, index) => selected.includes(index)));
      setDraft([]);
      setSelected([]);
      onSaved(result.added, result.skipped);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not add the selected suggestions.");
    } finally {
      setBusy(null);
    }
  }

  return <section className="panel ai-planner" aria-labelledby="planner-heading" aria-busy={!!busy}>
    <div className="ai-planner-header">
      <div>
        <h2 id="planner-heading">AI itinerary planner</h2>
        <p>Get a day-by-day draft, then pick what to add to your trip.</p>
      </div>
      <button className="button button-quiet" type="button" aria-expanded={open} aria-controls="planner-body" disabled={!!busy} onClick={() => setOpen(!open)}>
        {open ? "Hide planner" : "Plan with AI"}
      </button>
    </div>
    {open && <div id="planner-body">
      {!canGenerate && <p role="status">{hasDates ? "The AI planner supports trips of 1 to 14 days." : "Edit your trip and add start and end dates first."}</p>}
      <form onSubmit={generate} className="ai-planner-form">
        <label className="field-label">What would you like to do? <small>Optional</small>
          <textarea value={preferences} maxLength={800} disabled={!!busy} onChange={event => setPreferences(event.target.value)}
            placeholder="e.g. Start in Paro, a moderate pace, local food and one easy hike" rows={3} />
        </label>
        <p>Gemini receives your destination, trip dates and these preferences, not your saved bookings or contacts. Leave private details out.</p>
        <button className="button button-primary" disabled={!canGenerate || !!busy}>
          {busy === "draft" ? "Generating…" : draft.length ? "Generate a new draft" : "Generate itinerary"}
        </button>
      </form>
      {error && <p className="ai-planner-error" role="alert">{error}</p>}
      {!!draft.length && <div className="ai-planner-draft">
        <h3>Review suggested stops</h3>
        <p>These are ideas, not bookings. Check timing, access and opening hours before traveling.</p>
        {draft.map((stop, index) => <div key={index} className="ai-planner-stop">
          {(index === 0 || draft[index - 1].date !== stop.date) && <h4>{prettyDate(stop.date)}</h4>}
          <label>
            <input type="checkbox" checked={selected.includes(index)} disabled={!!busy} onChange={event =>
              setSelected(value => event.target.checked ? [...value, index] : value.filter(entry => entry !== index))} />
            <span><strong>{stop.time} · {stop.title}</strong>
              <span>{stop.type === "transport" ? `Suggested transfer: ${stop.from} → ${stop.to}` : stop.location}</span>
              {stop.notes && <small>{stop.notes}</small>}
            </span>
          </label>
        </div>)}
        <div className="ai-planner-footer">
          <button className="button button-primary" type="button" disabled={!!busy || !selected.length} onClick={() => void save()}>
            {busy === "save" ? "Adding…" : `Add selected (${selected.length})`}
          </button>
          <button className="button button-quiet" type="button" disabled={!!busy} onClick={() => { setDraft([]); setSelected([]); setError(""); }}>Discard draft</button>
        </div>
      </div>}
    </div>}
  </section>;
}
