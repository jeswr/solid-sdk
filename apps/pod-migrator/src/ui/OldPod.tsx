// AUTHORED-BY Claude Opus 5.6
/** The one question that decides what is suggested in the rest of the move. */
export function OldPodChoice({
  leaving,
  suggested,
  onChange,
}: {
  leaving: boolean;
  /** The first answer was chosen for the person. */
  suggested: boolean;
  onChange: (leaving: boolean) => void;
}) {
  return (
    <fieldset className="old-pod-choice">
      <legend>Are you leaving this service?</legend>
      {suggested && (
        <p className="muted">
          The first answer is chosen for you. Change it if you are keeping your old pod.
        </p>
      )}
      <label className="radio-option">
        <input type="radio" name="old-pod" checked={leaving} onChange={() => onChange(true)} />
        <span>
          <strong>Yes, I’m leaving it</strong>
          <small>
            Links in your data will lead to the new pod, your old account gets no access to the
            copies, and you get a list of what to do after the move.
          </small>
        </span>
      </label>
      <label className="radio-option">
        <input type="radio" name="old-pod" checked={!leaving} onChange={() => onChange(false)} />
        <span>
          <strong>No, I’m keeping it</strong>
          <small>You get a copy in the new pod. The old pod stays in use.</small>
        </span>
      </label>
    </fieldset>
  );
}
