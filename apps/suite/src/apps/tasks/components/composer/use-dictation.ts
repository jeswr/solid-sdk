// AUTHORED-BY Codex GPT-6
"use client";
import { useLayoutEffect, useRef, useState } from "react";
import {
  type LocalRecognizer,
  localDictation,
  type SpeechWindow,
} from "../../lib/compose/dictation";

export function useDictation(onTranscript: (text: string) => void) {
  const [create, setCreate] = useState<() => LocalRecognizer>();
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef<LocalRecognizer>(null);
  const receive = useRef(onTranscript);
  useLayoutEffect(() => {
    receive.current = onTranscript;
  }, [onTranscript]);
  useLayoutEffect(() => {
    if (process.env.NEXT_PUBLIC_SUITE_TARGET === "native") return;
    let mounted = true;
    void localDictation(window as SpeechWindow, navigator.language).then((factory) => {
      if (mounted && factory) setCreate(() => factory);
    });
    return () => {
      mounted = false;
      const recognition = active.current;
      active.current = null;
      recognition?.abort();
    };
  }, []);
  function cancel() {
    const recognition = active.current;
    active.current = null;
    recognition?.abort();
    setListening(false);
    setMessage("");
  }
  function toggle() {
    if (!create) return;
    try {
      if (active.current) {
        active.current.stop();
        return;
      }
      setMessage("");
      const recognition = create();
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
      setMessage("Dictation is unavailable. Try again or type your task.");
    }
  }
  return { available: Boolean(create), listening, message, toggle, cancel };
}
