-- AUTHORED-BY Claude Opus 5.6
import Answerable.G4Needs

/-!
# G-6. Attribution, in part

> A party that accepted a signed message can show later what was sent, which key signed it and which
> mandate it relied on. The sender cannot change it afterwards, and a relay does not become its author.
> That the key belongs to a named party also needs ASM-15.

Modelled: when the gate verifies a statement, whoever handed it over, the party that the accepted key
belongs to had signed exactly this modelled statement before. Not modelled: showing it to somebody else
later, which needs the
record store (ASM-12) and the other reader's own way of finding keys, and which mandate was relied on.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

def G6Author (_ : Env D) (run : Run D) : Prop :=
  ∀ h t n k s, Occurs run h ⟨t, .verify n k s⟩ →
    (∃ t', (⟨t', .sign n k s⟩ : Entry D) ∈ h) ∧ ∀ t' q, (⟨t', .sign q k s⟩ : Entry D) ∈ h → q = n

theorem g6_author
    (f : follows env R run = true) (rk : R.keyLookup = true)
    (a14 : Unforgeable run) (a15 : KeysAreParties env run) : G6Author env run := by
  intro h t n k s o
  have st := step_of_follows f o
  simp only [stepOk, rk, req_true] at st
  have only := a15 h t n k s o st
  obtain ⟨t', q, m⟩ := a14 h t k s (.inl ⟨n, o⟩)
  obtain rfl := only t' q s m
  exact ⟨⟨t', m⟩, fun t' q m => only t' q s m⟩

namespace G6Needs
open G4Needs (approval)

theorem not_vacuous : follows world {} G4Needs.good = true ∧ AllBut [] world G4Needs.good
    ∧ ∃ h t, Occurs G4Needs.good h ⟨t, .verify 1 1 (.approval approval)⟩ :=
  ⟨G4Needs.not_vacuous.1, G4Needs.not_vacuous.2.1,
    (runOf (given mandate ++ [.propose 1 pay] ++ G4Needs.asked)).tail, 6, mem_hist.2 (by decide)⟩

theorem breaks {R : Rules} {but : List Asm} (env : Env Action) (h : Run Action) (t : Time) (n : Party)
    (k : Key) (s : Statement Action) (f : follows env R (⟨t, .verify n k s⟩ :: h) = true)
    (a : AllBut but env (⟨t, .verify n k s⟩ :: h))
    (no : h.all (fun e => match e.ev with | .sign q _ _ => !decide (q = n) | _ => true) = true) :
    Breaks G6Author R but :=
  ⟨env, _, f, a, fun g => by
    obtain ⟨⟨t', m⟩, _⟩ := g h t n k s (List.suffix_refl _)
    simpa using List.all_eq_true.1 no _ m⟩

/-- A relay names itself, or a stranger names the principal: the key in the message is believed. -/
theorem needs_keyLookup : Breaks G6Author { keyLookup := false } [] :=
  breaks world (runOf [.sign 3 3 (.mandate mandate)]) 1 1 3 (.mandate mandate) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) (by decide)
theorem needs_unforgeable : Breaks G6Author {} [.unforgeable] :=
  breaks world [] 1 1 1 (.mandate mandate) (by decide)
    (allBut_of_check (fun _ => world_clock) (fun _ => world_digest) (by decide) (by decide)) (by decide)
theorem needs_keysAreParties : Breaks G6Author {} [.keysAreParties] :=
  breaks { world with gives := fun n k _ => decide (n = k) || decide (n = 1 ∧ k = 3) }
    (runOf [.sign 3 3 (.mandate mandate)]) 1 1 3 (.mandate mandate) (by decide)
    (allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide)) (by decide)

end G6Needs
end Answerable
