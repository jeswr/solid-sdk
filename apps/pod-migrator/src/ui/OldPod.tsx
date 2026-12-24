// AUTHORED-BY Claude Opus 5.6
/** The one question that decides what is suggested in the rest of the move. */
export function OldPodChoice({
  leaving,
  closing,
  onChange,
}: {
  leaving: boolean;
  /** The old pod is with a service that is known to be closing. */
  closing: boolean;
  onChange: (leaving: boolean) => void;
}) {
  return (
    <fieldset className="old-pod-choice">
      <legend>What happens to your old pod?</legend>
      {closing && (
        <p className="muted">
          Your old account is with Inrupt PodSpaces, which is expected to close, so the first answer
          is chosen for you.
        </p>
      )}
      <label className="radio-option">
        <input type="radio" name="old-pod" checked={leaving} onChange={() => onChange(true)} />
        <span>
          <strong>I’m leaving it</strong>
          <small>
            Its service is closing, or you will stop using it. Links in your data will lead to the
            new pod, and you get a list of what to do after the move.
          </small>
        </span>
      </label>
      <label className="radio-option">
        <input type="radio" name="old-pod" checked={!leaving} onChange={() => onChange(false)} />
        <span>
          <strong>I’m keeping it</strong>
          <small>You get a copy in the new pod. The old pod stays in use.</small>
        </span>
      </label>
    </fieldset>
  );
}
