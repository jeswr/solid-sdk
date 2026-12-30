-- AUTHORED-BY Claude Opus 5.6
import Answerable.G1Needs

/-!
# What an identity profile has to provide, and which profiles do (TH-4)

Every guarantee that rests on a signature uses ASM-15: the key that the identity profile gives for a
name is that party's (`KeysAreParties`). This file asks what each way of finding a key needs for it.

* **Keys held beforehand** (`pinned-key`): the entries have to be right. Nothing on the web matters.
* **Keys resolved from a name** (`webid`, or a `did` method that uses the web): somebody controls what
  the name leads to at each moment. The property holds as long as that is the named party, and fails
  when it isn't, for example after a domain lapsed. `email-endpoint` asks for more than the name: separate
  evidence of who controls the mailbox and for what.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {run : Run D}

/-! ## Keys held beforehand -/

/-- An entry in the principal's own list, or in a register's answer: this party has this key from
`start` until just before `stop` (ID-4). -/
structure Pin where
  name : Party
  key : Key
  start : Time
  stop : Time
deriving DecidableEq, Repr

/-- The key lookup of `pinned-key`. A blocked key is given for nobody. -/
def pinned (pins : List Pin) (blocked : List Key) (n : Party) (k : Key) (t : Time) : Bool :=
  !blocked.contains k
    && pins.any fun p => decide (p.name = n) && decide (p.key = k) && decide (p.start ≤ t)
      && decide (t < p.stop)

/-- Every entry is right: only the named party used the key. This is about whoever made the entry: the
principal, or a register that the principal accepts. -/
def PinsRight (pins : List Pin) (run : Run D) : Prop :=
  ∀ p ∈ pins, ∀ t q s, (⟨t, .sign q p.key s⟩ : Entry D) ∈ run → q = p.name

/-- **`pinned-key` gives ASM-15 when its entries are right.** -/
theorem pinned_gives_keys {pins : List Pin} {blocked : List Key} (e : env.gives = pinned pins blocked)
    (r : PinsRight pins run) : KeysAreParties env run := by
  intro h t n k s o g t' q s' m
  simp only [e, pinned, Bool.and_eq_true, List.any_eq_true, decide_eq_true_eq] at g
  obtain ⟨_, p, hp, ⟨⟨rfl, rfl⟩, _⟩, _⟩ := g
  exact r p hp t' q s' (o.sub m)

/-! ## Keys resolved from a name -/

/-- What names lead to. `served t n` lists the keys found under name `n` at time `t`, and
`controls t n` is who decides that. -/
structure Web where
  served : Time → Party → List Key
  controls : Time → Party → Party

/-- The key lookup of a profile that resolves names. -/
def resolved (w : Web) (n : Party) (k : Key) (t : Time) : Bool := (w.served t n).contains k

/-- Whoever controls a name publishes only keys that they alone use. -/
def OwnKeysServed (w : Web) (run : Run D) : Prop :=
  ∀ t n k, k ∈ w.served t n → ∀ t' q s, (⟨t', .sign q k s⟩ : Entry D) ∈ run → q = w.controls t n

/-- The further assumption: every name is controlled by the party it names, at every moment. It covers
domain names, certificates, web servers and resolvers, or the mailbox. -/
def NamesHeld (w : Web) : Prop := ∀ t n, w.controls t n = n

/-- **A resolving profile gives ASM-15 while every name is held by the party it names.** -/
theorem resolved_gives_keys {w : Web} (e : env.gives = resolved w) (o : OwnKeysServed w run)
    (n : NamesHeld w) : KeysAreParties env run := by
  intro h t p k s oc g t' q s' m
  simp only [e, resolved, List.contains_iff_mem] at g
  rw [o _ _ _ g t' q s' (oc.sub m), n]

/-! ## TH-4: a name changes hands -/

namespace TH4
open G4Needs (goes)
open G1Needs (outright byMandate authorizedB authorizedB_complete)

/-- Each name leads to the key of its party until time 1. Then the name of the principal lapses, and
the stranger, party 3, takes it over. -/
def lapsed : Web where
  served t n := if t ≥ 1 && n == 1 then [3] else [n]
  controls t n := if t ≥ 1 && n == 1 then 3 else n

def onTheWeb : Env Action := { world with gives := resolved lapsed }

/-- The stranger signs a mandate in the principal's name. The gate finds the stranger's key under that
name, and pays. -/
def taken : Run Action := runOf ([.sign 3 3 (.mandate outright), .verify 1 3 (.mandate outright)]
  ++ goes (byMandate 1))

/-- **TH-4 is open for a key resolved from the web.** The agent follows every rule, whoever controls a
name publishes only their own keys, and everything but ASM-15 holds. An action still goes out that
nobody with a right to it authorized, because one name was in the wrong hands. -/
theorem resolved_name_taken_over :
    onTheWeb.gives = resolved lapsed ∧ OwnKeysServed lapsed taken ∧ ¬ NamesHeld lapsed
      ∧ follows onTheWeb {} taken = true ∧ AllBut [.keysAreParties] onTheWeb taken
      ∧ ¬ G1 onTheWeb taken := by
  refine ⟨rfl, ?_, fun n => absurd (n 1 1) (by decide), by decide,
    allBut_of_check (fun _ _ => rfl) (fun _ _ _ h => h) (by decide) (by decide), fun g => ?_⟩
  · intro t n k hk t' q s m
    simp only [taken, runOf, goes, List.zipIdx, List.map, List.reverse, List.cons_append,
      List.nil_append, List.reverseAux, List.mem_cons, Entry.mk.injEq, Event.sign.injEq,
      List.not_mem_nil, reduceCtorEq, and_false, false_or, or_false] at m
    obtain ⟨_, rfl, rfl, _⟩ := m
    simp only [lapsed] at hk ⊢
    split at hk
    · rename_i c; simp [c]
    · rename_i c
      simp only [List.mem_singleton] at hk
      simp [c, hk]
  · have a := authorizedB_complete _ _ _ _ (g _ 3 (byMandate 1) true (List.suffix_refl _))
    exact absurd a (by decide)

/-- **A key that isn't pinned for a name is refused under that name**, whatever the web says. This is
about one lookup. It doesn't say that the entries are right (`PinsRight` does), and nothing about a
forged signature (ASM-14). -/
theorem unpinned_key_refused {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {pins : List Pin}
    {blocked : List Key} (rk : R.keyLookup = true) (e : env.gives = pinned pins blocked) {n : Party}
    {k : Key} (no : ∀ p ∈ pins, p.key = k → p.name ≠ n) (t : Time) (h : Run D) (s : Statement D) :
    stepOk env R h ⟨t, .verify n k s⟩ = false := by
  simp only [stepOk, rk, req_true, e, pinned, Bool.and_eq_false_iff, List.any_eq_false]
  refine .inr fun p hp c => ?_
  simp only [Bool.and_eq_true, decide_eq_true_eq] at c
  exact no p hp c.1.1.2 c.1.1.1

end TH4
end Answerable
