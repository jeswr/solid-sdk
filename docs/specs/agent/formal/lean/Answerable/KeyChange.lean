-- AUTHORED-BY Claude Opus 5.6
/-!
# A mandate and a change of the agent's key

Two rules for tying a mandate to an agent (AU-3) are compared.

* **The published rule** (`mandate-signed` 0.1): the mandate names the thumbprint of the
  agent's key.
* **The proposed rule**: the mandate names the agent's identifier, and the identity profile says
  which keys that identifier has at a given time.

What the proofs cover: this model, under the hypotheses that each theorem states. Signatures are
assumed to work: the `key` of a message is the key that really signed it. The proofs say nothing
about running code. They are only as good as the match between the definitions below and the text
of `12-identity.md` and `14-delegated-authority.md`.

**What the model leaves out.** Each of the two predicates below compares only how a mandate is tied to
its agent. They take for granted a well-formed mandate for the version in use, a proof that verified,
evidence about keys that may be used for this decision, and an authenticated status answer for this
very mandate that is still valid. They also take for granted that the receiver has learned of no
later withdrawal, end or block than the one shown. Issuer, scope, delegation, the message's own
dates, replay and approvals are not modelled. All of those checks remain necessary. That a mandate counts from its start until just
before its end is this model's reading.

The published rule is the one of version 0.1 of `mandate-signed`. The proposed rule is the one of
version 0.2, which the maintainer accepted on 30 December 2026 and the registry does not describe yet.
-/

namespace Answerable.KeyChange

/-- Times are natural numbers. Only their order matters. -/
abbrev Time := Nat
/-- An identifier of a party, such as a web address. It also stands for the party itself. -/
abbrev Name := Nat
/-- A public key, or its thumbprint. The two are not told apart, because digests do not collide. -/
abbrev Key := Nat

/-! ## The model -/

/-- One entry of the identity profile: `name` has `key` from `start` until just before `stop`
(ID-4: the start is inclusive and the end exclusive). -/
structure Entry where
  key : Key
  name : Name
  start : Time
  stop : Time
deriving DecidableEq

/-- What a receiver holds about keys: entries, and keys that are blocked outright. -/
structure View where
  entries : List Entry
  blocked : List Key

/-- The view gives `key` for `name` at `t`. A blocked key is given for nobody at any time. -/
def View.gives (v : View) (key : Key) (name : Name) (t : Time) : Prop :=
  key ∉ v.blocked ∧ ∃ e ∈ v.entries, e.key = key ∧ e.name = name ∧ e.start ≤ t ∧ t < e.stop

instance (v : View) (k : Key) (n : Name) (t : Time) : Decidable (v.gives k n t) := by
  unfold View.gives; infer_instance

/-- A signed message. `signer` is who really made the signature. No check can read it. -/
structure Msg where
  sender : Name
  key : Key
  signer : Name
  signed : Time
  received : Time

/-- A mandate. The proposed rule does not read `agentKey`, and the published one does. -/
structure Mandate where
  agent : Name
  agentKey : Key
  start : Time
  stop : Time

/-- What an authenticated status answer about one mandate says. -/
structure Status where
  withdrawn : Bool

/-- Inbound integrity (CORE-IN-1, ID-5): the key belonged to the stated sender at first receipt. -/
def integrity (v : View) (m : Msg) : Prop := v.gives m.key m.sender m.received

/-- The mandate is in force at the time of the decision. -/
def inForce (M : Mandate) (s : Status) (now : Time) : Prop :=
  M.start ≤ now ∧ now < M.stop ∧ s.withdrawn = false

/-- The published rule: the mandate names the key that signed the message. It compares no names. -/
def acceptsByKey (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time) : Prop :=
  integrity v m ∧ inForce M s now ∧ M.agentKey = m.key

/-- The proposed rule: the mandate names the sender. -/
def acceptsByName (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time) : Prop :=
  integrity v m ∧ inForce M s now ∧ M.agent = m.sender

instance (v : View) (m : Msg) : Decidable (integrity v m) := by
  unfold integrity; infer_instance
instance (M : Mandate) (s : Status) (t : Time) : Decidable (inForce M s t) := by
  unfold inForce; infer_instance
instance (v : View) (M : Mandate) (s : Status) (m : Msg) (t : Time) :
    Decidable (acceptsByKey v M s m t) := by unfold acceptsByKey; infer_instance
instance (v : View) (M : Mandate) (s : Status) (m : Msg) (t : Time) :
    Decidable (acceptsByName v M s m t) := by unfold acceptsByName; infer_instance

/-- The mandate is not withdrawn. -/
def clear : Status := ⟨false⟩

/-- `agent` has `old` until `change`, and `new` from that instant. -/
def rotated (agent : Name) (old new : Key) (start change stop : Time) : View :=
  ⟨[⟨old, agent, start, change⟩, ⟨new, agent, change, stop⟩], []⟩

/-! ## The example that the witnesses use

Sam's agent is 1 and another agent is 2. Key 10 is the agent's old key, 11 its new one, and 20 is
the other agent's. The key changes at 50. -/

def exView : View :=
  ⟨[⟨10, 1, 0, 50⟩, ⟨11, 1, 50, 100⟩, ⟨20, 2, 0, 100⟩], []⟩
def exMandate : Mandate := ⟨1, 10, 0, 100⟩

/-! ## 1. An ordinary change of key -/

/-- **Proposed rule: the mandate still works.** For every time of receipt inside the mandate, the
constructed view, with nothing blocked, gives a key with which the agent's message is accepted. -/
theorem name_survives_change
    (M : Mandate) (old new : Key) (change : Time) (t : Time) (h₁ : M.start ≤ t) (h₂ : t < M.stop) :
    ∃ key, ∀ signed, signed ≤ t → acceptsByName
      (rotated M.agent old new M.start change M.stop) M clear ⟨M.agent, key, M.agent, signed, t⟩ t := by
  by_cases h : t < change
  · exact ⟨old, fun _ _ => ⟨⟨by simp [rotated], _, List.mem_cons_self, rfl, rfl, h₁, h⟩,
      ⟨h₁, h₂, rfl⟩, rfl⟩⟩
  · exact ⟨new, fun _ _ => ⟨⟨by simp [rotated], _, List.mem_cons_of_mem _ List.mem_cons_self,
      rfl, rfl, Nat.le_of_not_lt h, h₂⟩, ⟨h₁, h₂, rfl⟩, rfl⟩⟩

/-- **Published rule: the mandate is dead from the change on.** No message received from then on is
accepted, whichever key signed it and whatever the status says. -/
theorem key_fails_after_change
    (M : Mandate) (old new : Key) (start change stop : Time) (hold : M.agentKey = old)
    (hne : old ≠ new) (s : Status) (m : Msg) (now : Time) (hm : change ≤ m.received) :
    ¬ acceptsByKey (rotated M.agent old new start change stop) M s m now := by
  rintro ⟨⟨_, e, he, hk, _, _, hstop⟩, _, hkey⟩
  simp only [rotated, List.mem_cons, List.not_mem_nil, or_false] at he
  rcases he with rfl | rfl
  · exact absurd hstop (Nat.not_lt.mpr hm)
  · exact hne (hold ▸ hkey.trans hk.symm)

/-- Both hypotheses can be met, and the rules then differ on one and the same message. -/
theorem change_witness :
    acceptsByKey exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    acceptsByName exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    ¬ acceptsByKey exView exMandate clear ⟨1, 11, 1, 60, 60⟩ 60 ∧
    acceptsByName exView exMandate clear ⟨1, 11, 1, 60, 60⟩ 60 := by decide

/-! ## 2. A message signed with the old key that arrives late (ID-5) -/

/-- First received at or after the change, it is refused under both rules, whenever it was signed. -/
theorem late_old_key_refused
    (M : Mandate) (old new : Key) (start change stop : Time) (hne : old ≠ new)
    (m : Msg) (hkey : m.key = old) (hm : change ≤ m.received) :
    ¬ integrity (rotated M.agent old new start change stop) m := by
  rintro ⟨_, e, he, hk, _, _, hstop⟩
  simp only [rotated, List.mem_cons, List.not_mem_nil, or_false] at he
  rcases he with rfl | rfl
  · exact absurd hstop (Nat.not_lt.mpr hm)
  · exact hne (hkey.symm.trans hk.symm)

/-- A message that was held, for example because a person was asked. In the constructed view, the message
is first received from the mandate start up to but excluding the change, and is decided at or after the
change. The modelled check uses the original receipt for the identity, with no block, and with the mandate within its
dates and not withdrawn at the decision. Every other check runs again too and is not modelled. -/
theorem held_across_change
    (M : Mandate) (old new : Key) (change now : Time) (m : Msg)
    (hs : m.sender = M.agent) (hk : m.key = old)
    (h₁ : M.start ≤ m.received) (h₂ : m.received < change) (h₃ : change ≤ now)
    (h₄ : now < M.stop) :
    acceptsByName (rotated M.agent old new M.start change M.stop) M clear m now :=
  ⟨⟨by simp [rotated], _, List.mem_cons_self, hk.symm, hs.symm, h₁, h₂⟩,
    ⟨Nat.le_trans h₁ (Nat.le_trans (Nat.le_of_lt h₂) h₃), h₄, rfl⟩, hs.symm⟩

/-- The late message is refused. A new message signed with the new key is accepted. The message that
arrived in time is accepted when it is decided later, and refused when the status in use then says that
the mandate is withdrawn. -/
theorem late_witness :
    ¬ acceptsByName exView exMandate clear ⟨1, 10, 1, 49, 51⟩ 51 ∧
    acceptsByName exView exMandate clear ⟨1, 11, 1, 52, 52⟩ 52 ∧
    acceptsByName exView exMandate clear ⟨1, 10, 1, 49, 49⟩ 60 ∧
    ¬ acceptsByName exView exMandate ⟨true⟩ ⟨1, 10, 1, 49, 49⟩ 60 := by decide

/-! ## 3. A copied mandate -/

/-- Who can sign with which key at which time. -/
abbrev Custody := Name → Key → Time → Prop

/-- A signature needs the key, and is made before the message arrives. -/
def Msg.genuine (c : Custody) (m : Msg) : Prop :=
  c m.signer m.key m.signed ∧ m.signed ≤ m.received

/-- **What has to hold for one name (ASM-15).** Whenever the view gives a key for the name, nobody
else could sign with that key up to then. This is more than correct entries: a key that is rightly
the agent's and that somebody else can also use breaks it. -/
def OnlyOwnKeys (v : View) (c : Custody) (n : Name) : Prop :=
  ∀ key t, v.gives key n t → ∀ who s, s ≤ t → c who key s → who = n

/-- **Proposed rule: a copied mandate is useless to anybody else**, as long as the identity profile
gives only the agent's own keys for the agent, and nobody else can use one of them. -/
theorem copied_mandate_useless
    (v : View) (c : Custody) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (hview : OnlyOwnKeys v c M.agent) (hgen : m.genuine c)
    (h : acceptsByName v M s m now) : m.signer = M.agent := by
  obtain ⟨hint, _, hname⟩ := h
  exact hview m.key m.received (hname ▸ hint) m.signer m.signed hgen.2 hgen.1

/-- **Published rule: the same, from less.** It needs only that nobody else can use the one key that
the mandate names. The identity profile may be wrong about every other key. This is what the
proposed rule gives up. -/
theorem copied_mandate_useless_by_key
    (v : View) (c : Custody) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (hkey : ∀ who t, c who M.agentKey t → who = M.agent) (hgen : m.genuine c)
    (h : acceptsByKey v M s m now) : m.signer = M.agent :=
  hkey m.signer m.signed (h.2.2 ▸ hgen.1)

/-- Each party uses its own keys and nobody else's. -/
def exCustody : Custody := fun who key _ =>
  (who = 1 ∧ (key = 10 ∨ key = 11)) ∨ (who = 2 ∧ key = 20)

/-- The hypotheses of both theorems can be met by a run in which a message is accepted. The other
agent, which shows the same mandate, is refused by both rules under its own name and the agent's. -/
theorem copied_witness :
    OnlyOwnKeys exView exCustody exMandate.agent ∧
    (∀ who t, exCustody who exMandate.agentKey t → who = exMandate.agent) ∧
    Msg.genuine exCustody ⟨1, 10, 1, 40, 40⟩ ∧
    acceptsByName exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    acceptsByKey exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    Msg.genuine exCustody ⟨2, 20, 2, 40, 40⟩ ∧
    ¬ acceptsByName exView exMandate clear ⟨2, 20, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByName exView exMandate clear ⟨1, 20, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByKey exView exMandate clear ⟨2, 20, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByKey exView exMandate clear ⟨1, 20, 2, 40, 40⟩ 40 := by
  refine ⟨?_, ?_, by simp [Msg.genuine, exCustody], by decide, by decide,
    by simp [Msg.genuine, exCustody], by decide, by decide, by decide, by decide⟩
  · rintro key t ⟨_, e, he, hk, hn, _, _⟩ who s _ hc
    simp only [exView, List.mem_cons, List.not_mem_nil, or_false] at he
    rcases hc with ⟨hw, _⟩ | ⟨_, hk'⟩
    · exact hw
    · subst hk'
      rcases he with rfl | rfl | rfl
      · exact absurd hk (by decide)
      · exact absurd hk (by decide)
      · exact absurd hn (by decide)
  · rintro who t (⟨hw, _⟩ | ⟨_, hk⟩)
    · exact hw
    · exact absurd hk (by decide)

/-- A view in which somebody gave the other agent's key (20) to the agent's name: a taken-over
document, or a register that is wrong. -/
def wrongView : View := ⟨[⟨10, 1, 0, 100⟩, ⟨20, 1, 0, 100⟩], []⟩

/-- **The cost, as a counterexample.** Without `OnlyOwnKeys` the proposed rule fails: the other
agent uses the mandate. The published rule refuses the same message. -/
theorem wrong_key_lets_another_in :
    Msg.genuine exCustody ⟨1, 20, 2, 40, 40⟩ ∧
    acceptsByName wrongView exMandate clear ⟨1, 20, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByKey wrongView exMandate clear ⟨1, 20, 2, 40, 40⟩ 40 :=
  ⟨by simp [Msg.genuine, exCustody], by decide, by decide⟩

/-- As before, and a third party can also use the agent's new key (11), which every entry rightly
gives to the agent. A service that hosts two agents could be such a party. -/
def sharedCustody : Custody := fun who key t => exCustody who key t ∨ (who = 3 ∧ key = 11)

/-- **A shared key, as a counterexample.** Nothing in the view is wrong, and the third party uses the
mandate under the proposed rule. The published rule exposes the mandate only to whoever can use the
one key it names. -/
theorem shared_key_lets_another_in :
    Msg.genuine sharedCustody ⟨1, 11, 3, 60, 60⟩ ∧
    acceptsByName exView exMandate clear ⟨1, 11, 3, 60, 60⟩ 60 ∧
    ¬ acceptsByKey exView exMandate clear ⟨1, 11, 3, 60, 60⟩ 60 :=
  ⟨by simp [Msg.genuine, sharedCustody], by decide, by decide⟩

/-- **The comparison of names is needed.** With integrity and the dates alone, the other agent uses
the copied mandate under its own name. -/
theorem dropping_the_name_lets_another_in :
    integrity exView ⟨2, 20, 2, 40, 40⟩ ∧ inForce exMandate clear 40 := by decide

/-! ## 4. A stolen key -/

/-- As before, and from 25 on a thief (3) can use the agent's old key (10). -/
def theftCustody : Custody := fun who key t => exCustody who key t ∨ (who = 3 ∧ key = 10 ∧ 25 ≤ t)

/-- **Neither rule stops a thief by itself.** Until somebody acts, both accept what the thief signs. -/
theorem stolen_key_works_at_first :
    Msg.genuine theftCustody ⟨1, 10, 3, 40, 40⟩ ∧
    acceptsByName exView exMandate clear ⟨1, 10, 3, 40, 40⟩ 40 ∧
    acceptsByKey exView exMandate clear ⟨1, 10, 3, 40, 40⟩ 40 :=
  ⟨by simp [Msg.genuine, theftCustody], by decide, by decide⟩

/-- **Way 1, a block.** A receiver that has blocked the key accepts nothing signed with it, also
when the message arrived before the block. -/
theorem blocked_key_refused (v : View) (m : Msg) (h : m.key ∈ v.blocked) : ¬ integrity v m :=
  fun hi => hi.1 h

/-- What the status place of one mandate says over time. -/
abbrev Place := Time → Status

/-- **Way 2, the withdrawal.** For an action with lasting effect the answer is made between `began`,
when the receiver got the message or took it up again, and the decision (AU-7a). Once the place says
from `from_` on that the mandate is withdrawn, neither rule accepts a message whose evaluation began
from then on, whichever key signed it and whenever it arrived. -/
theorem withdrawn_refused (v : View) (M : Mandate) (place : Place) (from_ : Time)
    (hplace : ∀ t, from_ ≤ t → (place t).withdrawn = true)
    (m : Msg) (began made now : Time) (hbegan : from_ ≤ began)
    (hfresh : began ≤ made ∧ made ≤ now) :
    ¬ acceptsByName v M (place made) m now ∧ ¬ acceptsByKey v M (place made) m now := by
  have h := hplace made (Nat.le_trans hbegan hfresh.1)
  constructor <;> rintro ⟨_, ⟨_, _, hs⟩, _⟩ <;> rw [h] at hs <;> exact absurd hs (by decide)

/-- A place that says from 42 on that the mandate is withdrawn. -/
def exPlace : Place := fun t => ⟨decide (42 ≤ t)⟩

/-- The hypotheses can be met. The example compares the answers that a receiver would get at 41 and at
42. If the first is still valid at 43, and the receiver has learned of no withdrawal, it accepts then:
a fresh answer is not knowledge of what happened since. -/
theorem withdrawn_witness :
    (∀ t, 42 ≤ t → (exPlace t).withdrawn = true) ∧
    acceptsByName exView exMandate (exPlace 41) ⟨1, 10, 3, 40, 40⟩ 43 ∧
    ¬ acceptsByName exView exMandate (exPlace 42) ⟨1, 10, 3, 42, 42⟩ 43 :=
  ⟨fun t h => by simp [exPlace, h], by decide, by decide⟩

/-- The identity source over time: what a register, or a document, says at each moment. -/
abbrev Source := Time → View

/-- An answer that a receiver got at `f` may be used at `now` while it has not expired, and only as long
as it has got no later one. `updates` are the times at which this receiver got and verified an answer
on one route. Asking without an answer is no update.

This model has one route. It assumes that each update is issued, received and verified at the same
instant, and that each later one replaces the earlier one. `reuse` gives a deadline from that instant,
which is not included. The lemmas about the end of a key concern messages first received at or after
that end. -/
def Usable (reuse : Time) (updates : List Time) (f now : Time) : Prop :=
  f ∈ updates ∧ f ≤ now ∧ now < f + reuse ∧ ∀ g ∈ updates, g ≤ now → g ≤ f

instance (r : Time) (l : List Time) (f t : Time) : Decidable (Usable r l f t) := by
  unfold Usable; infer_instance

/-- Every answer that the source gives from `ended` on excludes the key for the name from `ended` on. -/
def EndedAt (src : Source) (key : Key) (name : Name) (ended : Time) : Prop :=
  ∀ t, ended ≤ t → ∀ u, ended ≤ u → ¬ (src t).gives key name u

/-- An answer from after the end refuses every message first received after the end. -/
theorem newer_answer_refuses (src : Source) (M : Mandate) (s : Status) (bad : Key) (ended : Time)
    (hsrc : EndedAt src bad M.agent ended) (m : Msg) (f now : Time) (hkey : m.key = bad)
    (hrec : ended ≤ m.received) (hf : ended ≤ f) : ¬ acceptsByName (src f) M s m now := by
  rintro ⟨hint, _, hname⟩
  exact hsrc f hf m.received hrec (hkey ▸ hname ▸ hint)

/-- **Way 3, the end of the key: at the latest after the time of reuse.** -/
theorem ended_after_reuse (src : Source) (M : Mandate) (s : Status) (bad : Key)
    (ended reuse : Time) (updates : List Time) (hsrc : EndedAt src bad M.agent ended)
    (m : Msg) (f now : Time) (hkey : m.key = bad) (hrec : ended ≤ m.received)
    (huse : Usable reuse updates f now) (hnow : ended + reuse ≤ now) :
    ¬ acceptsByName (src f) M s m now :=
  newer_answer_refuses src M s bad ended hsrc m f now hkey hrec
    (Nat.le_of_add_le_add_right (Nat.le_of_lt (Nat.lt_of_le_of_lt hnow huse.2.2.1)))

/-- **A receiver that has learned of the end does not wait.** Once it has an answer from at or after the
end, an older answer that has not expired is no longer usable (CORE-S-2). -/
theorem ended_once_learned (src : Source) (M : Mandate) (s : Status) (bad : Key)
    (ended reuse : Time) (updates : List Time) (hsrc : EndedAt src bad M.agent ended)
    (m : Msg) (f g now : Time) (hkey : m.key = bad) (hrec : ended ≤ m.received)
    (huse : Usable reuse updates f now) (hg : g ∈ updates) (hlearned : ended ≤ g) (hgn : g ≤ now) :
    ¬ acceptsByName (src f) M s m now :=
  newer_answer_refuses src M s bad ended hsrc m f now hkey hrec
    (Nat.le_trans hlearned (huse.2.2.2 g hg hgn))

/-- A source that ends key 10 for the agent at 30 and gives it key 11 from then on. Nothing in it is
blocked, so every refusal below comes from the end of the key. -/
def exSource : Source := fun t =>
  if t < 30 then ⟨[⟨10, 1, 0, 100⟩], []⟩ else ⟨[⟨10, 1, 0, 30⟩, ⟨11, 1, 30, 100⟩], []⟩

theorem exSource_ended : EndedAt exSource 10 1 30 := by
  rintro t ht u hu ⟨_, e, he, hk, _, _, hstop⟩
  simp only [exSource, Nat.not_lt.mpr ht, if_false, List.mem_cons, List.not_mem_nil, or_false] at he
  rcases he with rfl | rfl
  · exact absurd hstop (Nat.not_lt.mpr hu)
  · exact absurd hk (by decide)

/-- **An example of the times.** With a reuse of 20, a receiver that got and verified an answer at
29, and none since, accepts the thief at 48. If it got another answer at 35, the old one is not usable
at 36 and the thief is refused, while the agent goes on with its new key under the same mandate. -/
theorem how_soon_example :
    Msg.genuine theftCustody ⟨1, 10, 3, 48, 48⟩ ∧
    Usable 20 [29] 29 48 ∧ acceptsByName (exSource 29) exMandate clear ⟨1, 10, 3, 48, 48⟩ 48 ∧
    ¬ Usable 20 [29, 35] 29 36 ∧ Usable 20 [29, 35] 35 36 ∧
    ¬ acceptsByName (exSource 35) exMandate clear ⟨1, 10, 3, 36, 36⟩ 36 ∧
    acceptsByName (exSource 35) exMandate clear ⟨1, 11, 1, 36, 36⟩ 36 :=
  ⟨by simp [Msg.genuine, theftCustody], by decide, by decide, by decide, by decide, by decide,
    by decide⟩

/-- A mandate signed after the theft for the same identifier. It names the new key, for the published
rule. -/
def secondMandate : Mandate := ⟨1, 11, 35, 100⟩

/-- **A new mandate for the old name.** The first mandate is withdrawn, and both rules refuse the thief. A
second one for the same identifier lets the thief in under the proposed rule at a receiver whose older
answer still gives the stolen key for the time of receipt. The published rule refuses, because the
second mandate names the new key. -/
theorem new_mandate_for_old_name :
    Msg.genuine theftCustody ⟨1, 10, 3, 40, 40⟩ ∧ Usable 20 [29] 29 40 ∧
    ¬ acceptsByName (exSource 29) exMandate ⟨true⟩ ⟨1, 10, 3, 40, 40⟩ 40 ∧
    ¬ acceptsByKey (exSource 29) exMandate ⟨true⟩ ⟨1, 10, 3, 40, 40⟩ 40 ∧
    acceptsByName (exSource 29) secondMandate clear ⟨1, 10, 3, 40, 40⟩ 40 ∧
    ¬ acceptsByKey (exSource 29) secondMandate clear ⟨1, 10, 3, 40, 40⟩ 40 :=
  ⟨by simp [Msg.genuine, theftCustody], by decide, by decide, by decide, by decide, by decide⟩

/-- **After a theft, a new name.** The new mandate names a new identifier. If no evidence gives the
stolen key for that identifier, a message signed with the stolen key is refused, whoever it says it
is from. What a receiver still believes about the old identifier does not matter, and neither does the
time. -/
theorem new_name_refuses_stolen_key (v : View) (M : Mandate) (s : Status) (bad : Key)
    (hview : ∀ t, ¬ v.gives bad M.agent t) (m : Msg) (now : Time) (hkey : m.key = bad) :
    ¬ acceptsByName v M s m now := by
  rintro ⟨hint, _, hname⟩
  exact hview m.received (hkey ▸ hname ▸ hint)

/-- A mandate signed after the theft for the agent under a new identifier (4), with a new key (12). -/
def renamedMandate : Mandate := ⟨4, 12, 35, 100⟩

/-- What a receiver may hold that has not learned of the end of key 10, and that has looked up the new
identifier. -/
def renamedView : View := ⟨[⟨10, 1, 0, 100⟩, ⟨12, 4, 35, 100⟩], []⟩

/-- The hypothesis can be met. That receiver still finds the stolen key valid for the old identifier. It
refuses the message with the stolen key under either claimed name when it is shown with the new mandate,
and accepts the agent under the new name. -/
theorem new_name_witness :
    (∀ t, ¬ renamedView.gives 10 renamedMandate.agent t) ∧
    integrity renamedView ⟨1, 10, 3, 40, 40⟩ ∧
    ¬ acceptsByName renamedView renamedMandate clear ⟨1, 10, 3, 40, 40⟩ 40 ∧
    ¬ acceptsByName renamedView renamedMandate clear ⟨4, 10, 3, 40, 40⟩ 40 ∧
    acceptsByName renamedView renamedMandate clear ⟨4, 12, 4, 40, 40⟩ 40 := by
  refine ⟨?_, by decide, by decide, by decide, by decide⟩
  rintro t ⟨_, e, he, hk, hn, _, _⟩
  simp only [renamedView, List.mem_cons, List.not_mem_nil, or_false] at he
  rcases he with rfl | rfl
  · exact absurd hn (by decide)
  · exact absurd hk (by decide)

/-! ## 5. Who may change the keys behind the identifier -/

/-- A request to add an entry, made at `time`. `byController` says that the controller of the name was
established in some way of its own, which the model takes for granted. `withKey` is a key whose
signature on the request verified. The model has additions only, no replacements or removals. -/
structure Change where
  entry : Entry
  byController : Bool
  withKey : Option Key
  time : Time

/-- Proposed (ID-4): only the controller of the name adds a key. A key of the agent is not enough. -/
def controllerOnly (_ : View) (ch : Change) : Bool := ch.byController

/-- The alternative: a key that the name has at that time may bring in the next one. -/
def keyIsEnough (v : View) (ch : Change) : Bool :=
  ch.byController || ch.withKey.any fun k => decide (v.gives k ch.entry.name ch.time)

def step (rule : View → Change → Bool) (v : View) (ch : Change) : View :=
  if rule v ch then { v with entries := ch.entry :: v.entries } else v

/-- **With `controllerOnly`, every entry was there at first or was added by the controller.** -/
theorem only_controller_adds (v : View) (changes : List Change) (e : Entry)
    (h : e ∈ (changes.foldl (step controllerOnly) v).entries) :
    e ∈ v.entries ∨ ∃ ch ∈ changes, ch.byController = true ∧ ch.entry = e := by
  induction changes generalizing v with
  | nil => exact .inl h
  | cons ch rest ih =>
    rcases ih _ h with h | ⟨c, hc, hb⟩
    · unfold step controllerOnly at h
      split at h
      · next hb =>
        rcases List.mem_cons.mp h with rfl | h
        · exact .inr ⟨ch, List.mem_cons_self, hb, rfl⟩
        · exact .inl h
      · exact .inl h
    · exact .inr ⟨c, List.mem_cons_of_mem _ hc, hb⟩

/-- As before, and the thief (3) also has a key of their own (31). -/
def enrolCustody : Custody := fun who key t => theftCustody who key t ∨ (who = 3 ∧ key = 31)

/-- **With `keyIsEnough` a theft outlives the stolen key.** At 40, while key 10 is valid, the thief uses
it to add a key of their own (31). Key 10 is then blocked, and the thief still uses the mandate. With
`controllerOnly` they do not. -/
theorem stolen_key_brings_in_another :
    let v : View := ⟨[⟨10, 1, 0, 100⟩], []⟩
    let theft : Change := ⟨⟨31, 1, 40, 100⟩, false, some 10, 40⟩
    let block (w : View) : View := { w with blocked := [10] }
    enrolCustody 3 10 40 ∧ Msg.genuine enrolCustody ⟨1, 31, 3, 60, 60⟩ ∧
    acceptsByName (block (step keyIsEnough v theft)) exMandate clear ⟨1, 31, 3, 60, 60⟩ 60 ∧
    ¬ acceptsByName (block (step controllerOnly v theft)) exMandate clear ⟨1, 31, 3, 60, 60⟩ 60 :=
  ⟨by simp [enrolCustody, theftCustody], by simp [Msg.genuine, enrolCustody], by decide, by decide⟩

/-! ## 6. The status key is never a key of the agent -/

/-- The check as proposed: the status key is no key that the receiver knows for the agent, at any
time, ended and blocked keys included. -/
def statusKeyApart (v : View) (agent : Name) (statusKey : Key) : Prop :=
  ∀ e ∈ v.entries, e.name = agent → e.key ≠ statusKey

/-- The weaker check: only the keys that the agent has now. -/
def statusKeyNotCurrent (v : View) (agent : Name) (statusKey : Key) (now : Time) : Prop :=
  ¬ v.gives statusKey agent now

instance (v : View) (n : Name) (k : Key) : Decidable (statusKeyApart v n k) := by
  unfold statusKeyApart; infer_instance
instance (v : View) (n : Name) (k : Key) (t : Time) : Decidable (statusKeyNotCurrent v n k t) := by
  unfold statusKeyNotCurrent; infer_instance

/-- **The agent cannot answer for its own mandate**, if the receiver knows every key that the agent
can sign with. That is a strong hypothesis. In practice the comparison finds only the reuse of a key
that the receiver knows, so the status key also has to be kept where the agent cannot use it. -/
theorem agent_cannot_sign_status (v : View) (c : Custody) (agent : Name) (statusKey : Key)
    (hknown : ∀ key t, c agent key t → ∃ e ∈ v.entries, e.name = agent ∧ e.key = key)
    (h : statusKeyApart v agent statusKey) (t : Time) : ¬ c agent statusKey t := by
  intro hc
  obtain ⟨e, he, hn, hk⟩ := hknown _ _ hc
  exact h e he hn hk

/-- The hypotheses can be met (status key 30). Looking only at present keys is not enough: at 60 the
agent's old key 10 passes the weaker check, and the agent can still sign with it. -/
theorem status_key_witness :
    (∀ key t, exCustody 1 key t → ∃ e ∈ exView.entries, e.name = 1 ∧ e.key = key) ∧
    statusKeyApart exView 1 30 ∧
    statusKeyNotCurrent exView 1 10 60 ∧ exCustody 1 10 60 ∧ ¬ statusKeyApart exView 1 10 := by
  refine ⟨?_, by decide, by decide, by simp [exCustody], by decide⟩
  intro key t h
  simp only [exCustody] at h
  rcases h with ⟨_, rfl | rfl⟩ | ⟨h, _⟩
  · exact ⟨⟨10, 1, 0, 50⟩, by simp [exView], rfl, rfl⟩
  · exact ⟨⟨11, 1, 50, 100⟩, by simp [exView], rfl, rfl⟩
  · exact absurd h (by decide)

end Answerable.KeyChange
