// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useLayoutEffect, useRef, useState } from "react";
import {
  dictationSupported,
  type LocalRecognizer,
  localDictation,
  type SpeechWindow,
} from "../../lib/compose/dictation";

const UNAVAILABLE = "Dictation is unavailable. Try again or type your task.";
export const DICTATION_UNSUPPORTED =
  "Dictation isn't available for your language on this device. Type your task.";

export function useDictation(onTranscript: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const create = useRef<() => LocalRecognizer>(undefined);
  const starting = useRef(false);
  const mounted = useRef(true);
  // Bumped by cancel, so a probe that resolves after Escape or saving starts nothing.
  const epoch = useRef(0);
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef<LocalRecognizer>(null);
  const receive = useRef(onTranscript);
  useLayoutEffect(() => {
    receive.current = onTranscript;
  }, [onTranscript]);
  useLayoutEffect(() => {
    mounted.current = true;
    // No probe here: only a synchronous check that an on-device recogniser exists.
    if (process.env.NEXT_PUBLIC_SUITE_TARGET !== "native")
      setSupported(dictationSupported(window as SpeechWindow));
    return () => {
      mounted.current = false;
      const recognition = active.current;
      active.current = null;
      recognition?.abort();
    };
  }, []);
  function cancel() {
    epoch.current++;
    const recognition = active.current;
    active.current = null;
    recognition?.abort();
    setListening(false);
    setMessage("");
  }
  async function toggle() {
    if (!supported || starting.current) return;
    if (active.current) {
      try {
        active.current.stop();
      } catch {
        cancel();
        setMessage(UNAVAILABLE);
      }
      return;
    }
    setMessage("");
    if (!create.current) {
      starting.current = true;
      const started = epoch.current;
      const factory = await localDictation(window as SpeechWindow, navigator.language);
      starting.current = false;
      if (!mounted.current || started !== epoch.current) return;
      if (!factory) {
        setSupported(false);
        setMessage(DICTATION_UNSUPPORTED);
        return;
      }
      create.current = factory;
    }
    try {
      const recognition = create.current();
      active.current = recognition;
      setListening(true);
      recognition.onresult = ({ results }) => {
        if (active.current !== recognition) return;
        const result = results[0];
        const text = result?.[0]?.transcript.trim();
        if (result?.isFinal && text) {
          cancel();
          receive.current(text);
        }
      };
      recognition.onerror = ({ error }) => {
        if (active.current !== recognition) return;
        cancel();
        setMessage(
          error === "not-allowed"
            ? "Microphone access was denied. You can still type your task."
            : "Couldn't hear your task. Try again or type it.",
        );
      };
      recognition.onend = () => {
        if (active.current !== recognition) return;
        active.current = null;
        setListening(false);
        setMessage("No speech captured. Try again or type your task.");
      };
      recognition.start();
    } catch {
      cancel();
      setMessage(UNAVAILABLE);
    }
  }
  return {
    available: supported,
    listening,
    message,
    toggle: () => void toggle(),
    cancel,
  };
}
