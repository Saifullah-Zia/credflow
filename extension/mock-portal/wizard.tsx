import { useState } from "react";
import { createRoot } from "react-dom/client";

/**
 * A React wizard with controlled inputs: values live in React state, so a filler that only sets .value without the
 * events React listens for would be lost on the next render. Each step must keep what CredFlow filled.
 */
type Data = Record<string, string>;
const STEPS = ["Provider", "Credentials", "Attestation"];

function Field({ label, name, data, set, type = "text", required = false, placeholder = "" }: {
  label: string; name: string; data: Data; set: (d: Data) => void; type?: string; required?: boolean; placeholder?: string;
}) {
  const id = `w_${name}`;
  return (
    <label htmlFor={id}>{label}{required ? " *" : ""}
      <input id={id} name={name} type={type} required={required} placeholder={placeholder} value={data[name] || ""}
        onChange={(e) => set({ ...data, [name]: e.target.value })} />
    </label>
  );
}

function App() {
  const [step, setStep] = useState(0);
  const [data, setData] = useState<Data>({});
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const p = { data, set: setData };
  const need: Record<number, string[]> = { 0: ["first", "last", "npi"], 1: ["license"] };
  const next = () => {
    const missing = (need[step] || []).filter((k) => !data[k]);
    if (missing.length) { setErr("Please complete the required fields."); return; }
    setErr(""); setStep(step + 1);
  };
  return (
    <form onSubmit={(e) => { e.preventDefault(); setDone(true); }}>
      <ol className="steps">{STEPS.map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined}>{i + 1}. {s}</li>)}</ol>
      {step === 0 && (
        <section><h2>Provider details</h2><div className="grid">
          <Field label="First name" name="first" required {...p} />
          <Field label="Last name" name="last" required {...p} />
          <Field label="Individual NPI" name="npi" required {...p} />
          <Field label="Email" name="email" type="email" {...p} />
        </div></section>
      )}
      {step === 1 && (
        <section><h2>Professional license</h2><div className="grid">
          <Field label="License number" name="license" required {...p} />
          <Field label="License expiration date" name="license_exp" placeholder="MM/DD/YYYY" {...p} />
        </div>
        <h2>Malpractice insurance</h2><div className="grid">
          <Field label="Insurance carrier" name="carrier" {...p} />
          <Field label="Policy number" name="policy" {...p} />
        </div></section>
      )}
      {step === 2 && (
        <section><h2>Attestation</h2>
          <p className="note">I attest that the information provided is accurate.</p>
          <div className="grid">
            <Field label="Signature" name="signature" {...p} />
            <Field label="I agree (type YES)" name="agree" {...p} />
          </div></section>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      <p>
        {step > 0 && <button type="button" onClick={() => setStep(step - 1)}>Back</button>}{" "}
        {step < STEPS.length - 1 ? <button type="button" onClick={next}>Next</button> : <button type="submit">Submit</button>}
      </p>
      <p id="state" data-testid="state" style={{ fontSize: 12, color: "#6b7280" }}>Kept in page state: {Object.keys(data).filter((k) => data[k]).sort().join(", ") || "nothing yet"}</p>
      {done && <p>Submitted on this test page only.</p>}
    </form>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
