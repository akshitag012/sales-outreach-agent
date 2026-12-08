"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Speech to text for any text box. Wrap an <input> or <textarea>; a microphone button appears in
 * its corner when the browser supports the Web Speech API (Chrome, Edge, Safari). What the user
 * says is appended to the box as if typed, so controlled and uncontrolled fields both work.
 * Browsers without support (for example Firefox) simply show no button.
 *
 * Privacy: the browser does the recognition. Chrome sends the audio to Google's speech service,
 * Safari to Apple's; the app itself never receives or stores audio.
 */

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Appends text to a field and fires an input event so React state updates too. */
export function appendToField(el: HTMLInputElement | HTMLTextAreaElement, text: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  const current = el.value;
  const sep = current && !/\s$/.test(current) ? " " : "";
  const next = current + sep + text;
  if (setter) setter.call(el, next);
  else el.value = next;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Indian English by default; pass `lang` (a BCP 47 tag such as "hi-IN" or "en-US") to change it. */
export const DEFAULT_DICTATION_LANG = "en-IN";

export function Dictate({ children, className = "", lang = DEFAULT_DICTATION_LANG }: { children: ReactNode; className?: string; lang?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const rec = useRef<Recognition | null>(null);
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string>();

  useEffect(() => {
    // Feature detection has to wait for the browser; the server render has no microphone button.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(!!recognitionCtor());
    return () => rec.current?.stop();
  }, []);

  const field = () =>
    wrap.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("textarea, input:not([type=hidden]):not([type=checkbox])") ?? null;

  function toggle() {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    const el = field();
    if (!Ctor || !el) return;
    const r = new Ctor();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        const text = result[0]!.transcript.trim();
        if (result.isFinal) {
          if (text) appendToField(el, text);
        } else {
          pending += ` ${text}`;
        }
      }
      setInterim(pending.trim());
    };
    r.onerror = (e) => setError(e.error === "not-allowed" ? "Microphone access was blocked. Allow it in the browser to dictate." : undefined);
    r.onend = () => {
      setListening(false);
      setInterim("");
      el.focus();
    };
    rec.current = r;
    setError(undefined);
    r.start();
    setListening(true);
  }

  return (
    <div ref={wrap} className={`relative ${supported ? "[&_input]:pr-10 [&_textarea]:pr-10" : ""} ${className}`}>
      {children}
      {supported && (
        <button
          type="button"
          onClick={toggle}
          aria-label={listening ? "Stop dictation" : "Dictate"}
          aria-pressed={listening}
          title={listening ? "Stop dictation" : "Dictate instead of typing"}
          className={`absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full transition ${
            listening ? "animate-pulse bg-red-600 text-white" : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900"
          }`}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
          </svg>
        </button>
      )}
      {listening && (
        <p className="mt-1 text-xs text-red-700" aria-live="polite">
          Listening{interim ? `: ${interim}` : "..."} Click the microphone to stop.
        </p>
      )}
      {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
    </div>
  );
}
