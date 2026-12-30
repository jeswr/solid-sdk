-- AUTHORED-BY Claude Opus 5.6
/-!
# TH-46: an acknowledgement that is withheld or lost

One offer under `signed-offer-acceptance`, in version 0.1 and 0.2 alike. The offeror may be dishonest
and the network may lose anything, so nothing here says that a message arrives or that an answer is
given. What the offeror can't do is break a rule and hide it: an admission and a withdrawal are signed,
so a run in which both stand is evidence against it. The runs below break no such rule.

Not modelled: signatures and the links between the messages, the time until which the offer stands,
replacements, more than one acceptance, a final refusal, and the end of an agreement.
-/

namespace Answerable.Commitments

inductive Event where
  /-- The acceptor sends its `accept`. -/
  | accept
  /-- It reaches the offeror. -/
  | acceptArrives
  /-- The offeror admits it. From this moment both are bound. -/
  | admit
  /-- The offeror withdraws the offer. -/
  | withdraw
  /-- The receipt for the `accept` reaches the acceptor. -/
  | receiptArrives
  /-- The withdrawal reaches the acceptor. -/
  | withdrawArrives
deriving DecidableEq, Repr

/-- Newest first. -/
abbrev Run := List Event

/-- What the profile lets happen next. -/
def next (h : Run) : Event → Bool
  | .accept => true
  | .acceptArrives => h.contains .accept
  | .admit => h.contains .acceptArrives && !h.contains .withdraw
  -- An offer that was accepted can't be withdrawn any more.
  | .withdraw => !h.contains .admit
  -- Only an offeror that admitted the `accept` signs a receipt for it.
  | .receiptArrives => h.contains .admit
  | .withdrawArrives => h.contains .withdraw

def allowed : Run → Bool
  | [] => true
  | e :: h => next h e && allowed h

def InEffect (r : Run) : Prop := .admit ∈ r

/-- What the acceptor sees: what it sends, and what reaches it. -/
def acceptorSees (r : Run) : Run := r.filter fun
  | .accept | .receiptArrives | .withdrawArrives => true
  | _ => false

/-- **The acceptor can't know.** No way of reading what it holds tells whether the agreement stands,
once its `accept` is sent. -/
theorem acceptor_cannot_tell : ¬ ∃ judge : Run → Bool,
    ∀ r, allowed r = true → .accept ∈ r → (judge (acceptorSees r) = true ↔ InEffect r) := by
  rintro ⟨judge, j⟩
  have yes := j [.admit, .acceptArrives, .accept] (by decide) (by decide)
  have no := j [.withdraw, .acceptArrives, .accept] (by decide) (by decide)
  have same : acceptorSees [.admit, .acceptArrives, .accept]
      = acceptorSees [.withdraw, .acceptArrives, .accept] := by decide
  rw [same] at yes
  exact absurd (no.1 (yes.2 (by simp [InEffect]))) (by simp [InEffect])

/-- **The offeror can choose, while it hasn't decided.** The acceptance arrived, and the offeror has neither
admitted nor withdrawn. Both are then open to it, and the acceptor sees no difference. Once it has
admitted, it has no choice any more, also when the receipt is lost. The acceptor still can't tell. -/
theorem offeror_can_choose (r : Run) (ok : allowed r = true) (arrived : .acceptArrives ∈ r)
    (undecided : .admit ∉ r ∧ .withdraw ∉ r) :
    allowed (.admit :: r) = true ∧ InEffect (.admit :: r)
      ∧ allowed (.withdraw :: r) = true ∧ ¬ InEffect (.withdraw :: r)
      ∧ acceptorSees (.admit :: r) = acceptorSees (.withdraw :: r) := by
  refine ⟨?_, by simp [InEffect], ?_, ?_, by simp [acceptorSees]⟩
  · simp [allowed, next, ok, arrived, undecided.2]
  · simp [allowed, next, ok, undecided.1]
  · simpa [InEffect] using undecided.1

theorem choice_not_vacuous : allowed [.acceptArrives, .accept] = true
    ∧ Event.acceptArrives ∈ [Event.acceptArrives, .accept]
    ∧ Event.admit ∉ [Event.acceptArrives, .accept] ∧ Event.withdraw ∉ [Event.acceptArrives, .accept] :=
  by decide

/-- **A receipt from an offeror that follows the rules shows that it admitted.** From then on no withdrawal
of the offer fits the rules. A dishonest offeror can sign a receipt for something it didn't admit, and
an agreement can end later in ways that aren't modelled (`allowed` excludes both). -/
theorem receipt_settles (r later : Run) (ok : allowed (later ++ r) = true)
    (held : .receiptArrives ∈ r) :
    InEffect (later ++ r) ∧ allowed (.withdraw :: (later ++ r)) = false := by
  have admitted : ∀ s : Run, allowed s = true → .receiptArrives ∈ s → .admit ∈ s := by
    intro s
    induction s with
    | nil => intro _ m; cases m
    | cons e h ih =>
      intro ok m
      simp only [allowed, Bool.and_eq_true] at ok
      rcases List.mem_cons.1 m with rfl | m
      · exact List.mem_cons_of_mem _ (by simpa [next] using ok.1)
      · exact List.mem_cons_of_mem _ (ih ok.2 m)
  have a := admitted _ ok (List.mem_append_right _ held)
  have c := List.contains_iff_mem.2 a
  exact ⟨a, by simp only [allowed, next, c, Bool.not_true, Bool.false_and]⟩

theorem receipt_not_vacuous : allowed [.receiptArrives, .admit, .acceptArrives, .accept] = true := by
  decide

end Answerable.Commitments
