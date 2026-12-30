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

Nothing here is published wording. The proposed rule changes what a specification requires, so it
waits for the maintainer.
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

/-- A status answer about one mandate. `stopped` is new in the proposal: keys of the agent that
the mandate no longer covers. -/
structure Status where
  withdrawn : Bool
  stopped : List Key

/-- Inbound integrity (CORE-IN-1, ID-5): the key belonged to the stated sender at first receipt. -/
def integrity (v : View) (m : Msg) : Prop := v.gives m.key m.sender m.received

/-- The mandate is in force at the time of the decision. -/
def inForce (M : Mandate) (s : Status) (now : Time) : Prop :=
  M.start ≤ now ∧ now < M.stop ∧ s.withdrawn = false

/-- The published rule: the mandate names the key that signed the message. -/
def acceptsByKey (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time) : Prop :=
  integrity v m ∧ inForce M s now ∧ M.agent = m.sender ∧ M.agentKey = m.key

/-- The proposed rule: the mandate names the sender, and its status does not stop the key. -/
def acceptsByName (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time) : Prop :=
  integrity v m ∧ inForce M s now ∧ M.agent = m.sender ∧ m.key ∉ s.stopped

instance (v : View) (m : Msg) : Decidable (integrity v m) := by
  unfold integrity; infer_instance
instance (M : Mandate) (s : Status) (t : Time) : Decidable (inForce M s t) := by
  unfold inForce; infer_instance
instance (v : View) (M : Mandate) (s : Status) (m : Msg) (t : Time) :
    Decidable (acceptsByKey v M s m t) := by unfold acceptsByKey; infer_instance
instance (v : View) (M : Mandate) (s : Status) (m : Msg) (t : Time) :
    Decidable (acceptsByName v M s m t) := by unfold acceptsByName; infer_instance

/-- Nothing withdrawn and no key stopped. -/
def clear : Status := ⟨false, []⟩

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

/-- **Proposed rule: the mandate still works.** At every moment of the mandate there is a key with
which the agent's message is accepted, before, at and after the change. -/
theorem name_survives_change
    (M : Mandate) (old new : Key) (change : Time) (t : Time) (h₁ : M.start ≤ t) (h₂ : t < M.stop) :
    ∃ key, ∀ signed, acceptsByName (rotated M.agent old new M.start change M.stop) M clear
      ⟨M.agent, key, M.agent, signed, t⟩ t := by
  by_cases h : t < change
  · exact ⟨old, fun _ => ⟨⟨by simp [rotated], _, List.mem_cons_self, rfl, rfl, h₁, h⟩,
      ⟨h₁, h₂, rfl⟩, rfl, by simp [clear]⟩⟩
  · exact ⟨new, fun _ => ⟨⟨by simp [rotated], _, List.mem_cons_of_mem _ List.mem_cons_self,
      rfl, rfl, Nat.le_of_not_lt h, h₂⟩, ⟨h₁, h₂, rfl⟩, rfl, by simp [clear]⟩⟩

/-- **Published rule: the mandate is dead from the change on.** No message received from then on is
accepted, whichever key signed it and whatever the status says. -/
theorem key_fails_after_change
    (M : Mandate) (old new : Key) (start change stop : Time) (hold : M.agentKey = old)
    (hne : old ≠ new) (s : Status) (m : Msg) (now : Time) (hm : change ≤ m.received) :
    ¬ acceptsByKey (rotated M.agent old new start change stop) M s m now := by
  rintro ⟨⟨_, e, he, hk, _, _, hstop⟩, _, _, hkey⟩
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

/-- First received before the change and decided after it, for example because a person was asked:
the key is judged at first receipt, so the message is still accepted. -/
theorem held_across_change
    (M : Mandate) (old new : Key) (change now : Time) (m : Msg)
    (hs : m.sender = M.agent) (hk : m.key = old)
    (h₁ : M.start ≤ m.received) (h₂ : m.received < change) (h₃ : m.received ≤ now)
    (h₄ : now < M.stop) :
    acceptsByName (rotated M.agent old new M.start change M.stop) M clear m now :=
  ⟨⟨by simp [rotated], _, List.mem_cons_self, hk.symm, hs.symm, h₁, h₂⟩,
    ⟨Nat.le_trans h₁ h₃, h₄, rfl⟩, hs.symm, by simp [clear]⟩

/-- The late message is refused, the same request signed with the new key is accepted, and the
message that arrived in time is accepted when it is decided later. -/
theorem late_witness :
    ¬ acceptsByName exView exMandate clear ⟨1, 10, 1, 49, 51⟩ 51 ∧
    acceptsByName exView exMandate clear ⟨1, 11, 1, 52, 52⟩ 52 ∧
    acceptsByName exView exMandate clear ⟨1, 10, 1, 49, 49⟩ 60 := by decide

/-! ## 3. A copied mandate -/

/-- Who can sign with which key at which time. -/
abbrev Custody := Name → Key → Time → Prop

/-- A signature needs the key, and is made before the message arrives. -/
def Msg.genuine (c : Custody) (m : Msg) : Prop :=
  c m.signer m.key m.signed ∧ m.signed ≤ m.received

/-- **What the identity profile has to provide for one name (ASM-15).** Whenever the view gives a
key for the name, nobody else could sign with that key up to then. -/
def OnlyOwnKeys (v : View) (c : Custody) (n : Name) : Prop :=
  ∀ key t, v.gives key n t → ∀ who s, s ≤ t → c who key s → who = n

/-- **Proposed rule: a copied mandate is useless to anybody else**, as long as the identity profile
gives only the agent's own keys for the agent. -/
theorem copied_mandate_useless
    (v : View) (c : Custody) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (hview : OnlyOwnKeys v c M.agent) (hgen : m.genuine c)
    (h : acceptsByName v M s m now) : m.signer = M.agent := by
  obtain ⟨hint, _, hname, _⟩ := h
  exact hview m.key m.received (hname ▸ hint) m.signer m.signed hgen.2 hgen.1

/-- **Published rule: the same, from less.** It needs only that nobody else can use the one key that
the mandate names. The identity profile may be wrong about every other key. This is what the
proposed rule gives up. -/
theorem copied_mandate_useless_by_key
    (v : View) (c : Custody) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (hkey : ∀ who t, c who M.agentKey t → who = M.agent) (hgen : m.genuine c)
    (h : acceptsByKey v M s m now) : m.signer = M.agent :=
  hkey m.signer m.signed (h.2.2.2 ▸ hgen.1)

/-- Each party uses its own keys and nobody else's. -/
def exCustody : Custody := fun who key _ =>
  (who = 1 ∧ (key = 10 ∨ key = 11)) ∨ (who = 2 ∧ key = 20)

/-- The hypotheses of both theorems can be met by a run in which a message is accepted. The other
agent, which shows the same mandate, is refused under its own name and under the agent's. -/
theorem copied_witness :
    OnlyOwnKeys exView exCustody exMandate.agent ∧
    (∀ who t, exCustody who exMandate.agentKey t → who = exMandate.agent) ∧
    Msg.genuine exCustody ⟨1, 10, 1, 40, 40⟩ ∧
    acceptsByName exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    acceptsByKey exView exMandate clear ⟨1, 10, 1, 40, 40⟩ 40 ∧
    Msg.genuine exCustody ⟨2, 20, 2, 40, 40⟩ ∧
    ¬ acceptsByName exView exMandate clear ⟨2, 20, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByName exView exMandate clear ⟨1, 20, 2, 40, 40⟩ 40 := by
  refine ⟨?_, ?_, by simp [Msg.genuine, exCustody], by decide, by decide,
    by simp [Msg.genuine, exCustody], by decide, by decide⟩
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

/-- **The comparison of names is needed.** With integrity and the dates alone, the other agent uses
the copied mandate under its own name. -/
theorem dropping_the_name_lets_another_in :
    integrity exView ⟨2, 20, 2, 40, 40⟩ ∧ inForce exMandate clear 40 := by decide

/-! ## 4. A stolen key -/

/-- **Neither rule stops a thief by itself.** Until somebody acts, the stolen key 10 is accepted. -/
theorem stolen_key_works_at_first :
    acceptsByName exView exMandate clear ⟨1, 10, 2, 40, 40⟩ 40 ∧
    acceptsByKey exView exMandate clear ⟨1, 10, 2, 40, 40⟩ 40 := by decide

/-- **Way 1, a block.** A receiver that has blocked the key accepts nothing signed with it, also
when the message arrived before the block. -/
theorem blocked_key_refused (v : View) (m : Msg) (h : m.key ∈ v.blocked) : ¬ integrity v m :=
  fun hi => hi.1 h

/-- **Way 2, the mandate's status.** A key that the status answer stops is refused under this
mandate, whatever the receiver's view of the agent's keys says. -/
theorem stopped_key_refused (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (h : m.key ∈ s.stopped) : ¬ acceptsByName v M s m now :=
  fun ha => ha.2.2.2 h

/-- Stopping one key leaves the mandate in force for the agent's other keys. -/
theorem other_keys_unaffected (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (bad : Key) (hne : m.key ≠ bad) (h : acceptsByName v M s m now) :
    acceptsByName v M ⟨s.withdrawn, bad :: s.stopped⟩ m now := by
  obtain ⟨h₁, h₂, h₃, h₄⟩ := h
  exact ⟨h₁, h₂, h₃, by simp [hne, h₄]⟩

/-- A stopped key can only take away: whatever is accepted with it stopped was accepted without. -/
theorem stopping_only_narrows (v : View) (M : Mandate) (s : Status) (m : Msg) (now : Time)
    (keys : List Key) (h : acceptsByName v M ⟨s.withdrawn, keys ++ s.stopped⟩ m now) :
    acceptsByName v M s m now := by
  obtain ⟨h₁, h₂, h₃, h₄⟩ := h
  exact ⟨h₁, h₂, h₃, fun hk => h₄ (List.mem_append_right _ hk)⟩

/-- The status place over time, for one mandate. -/
abbrev Place := Time → Status

/-- **How soon, by the status.** For an action with lasting effect the answer is made at or after
receipt (AU-7a). So once the place says from `at_` on that the key is stopped, no message received
from then on is accepted with that key. -/
theorem stopped_at_once (v : View) (M : Mandate) (place : Place) (bad : Key) (at_ : Time)
    (hplace : ∀ t, at_ ≤ t → bad ∈ (place t).stopped)
    (m : Msg) (made now : Time) (hkey : m.key = bad) (hrec : at_ ≤ m.received)
    (hfresh : m.received ≤ made) : ¬ acceptsByName v M (place made) m now :=
  stopped_key_refused v M _ m now (hkey ▸ hplace made (Nat.le_trans hrec hfresh))

/-- The identity source over time: what a register, or a document, says at each moment. -/
abbrev Source := Time → View

/-- **Way 3, the identity source, and how soon.** A receiver uses an answer fetched at `fetched` for
at most `reuse`. If the source, asked from `ended` on, no longer gives the key to the agent for any
time from `ended` on, the key is refused for every message received at or after `ended + reuse`. -/
theorem ended_after_reuse (src : Source) (M : Mandate) (s : Status) (bad : Key) (ended reuse : Time)
    (hsrc : ∀ t, ended ≤ t → ∀ u, ended ≤ u → ¬ (src t).gives bad M.agent u)
    (m : Msg) (fetched now : Time) (hkey : m.key = bad)
    (hrec : ended + reuse ≤ m.received) (hreuse : m.received ≤ fetched + reuse) :
    ¬ acceptsByName (src fetched) M s m now := by
  rintro ⟨hint, _, hname, _⟩
  have hf : ended ≤ fetched := Nat.le_of_add_le_add_right (Nat.le_trans hrec hreuse)
  exact hsrc fetched hf m.received (Nat.le_trans (Nat.le_add_right _ _) hrec) (hkey ▸ hname ▸ hint)

/-- A source that ends key 10 for the agent at 30 and gives it key 11 instead. -/
def exSource : Source := fun t =>
  if t < 30 then ⟨[⟨10, 1, 0, 100⟩], []⟩ else ⟨[⟨10, 1, 0, 30⟩, ⟨11, 1, 30, 100⟩], [10]⟩

/-- **The bound is exact.** With a reuse of 20, the stolen key is accepted at 49 on an answer from
29, and not at 50. The status way refuses it at 30 already, on the same old answer about keys, while
the agent goes on under the same mandate with its new key. -/
theorem how_soon_witness :
    acceptsByName (exSource 29) exMandate clear ⟨1, 10, 2, 49, 49⟩ 49 ∧
    (∀ t, 30 ≤ t → ¬ (exSource t).gives 10 1 50) ∧
    ¬ acceptsByName (exSource 30) exMandate clear ⟨1, 10, 2, 50, 50⟩ 50 ∧
    ¬ acceptsByName (exSource 29) exMandate ⟨false, [10]⟩ ⟨1, 10, 2, 30, 30⟩ 30 ∧
    acceptsByName (exSource 30) exMandate ⟨false, [10]⟩ ⟨1, 11, 1, 31, 31⟩ 31 := by
  refine ⟨by decide, ?_, by decide, by decide, by decide⟩
  intro t ht hg
  simp only [exSource, Nat.not_lt.mpr ht, if_false] at hg
  exact hg.1 (by decide)

/-- **Withdrawing and signing again is not enough.** The old mandate is withdrawn and a new one is
signed for the same agent (key 11 under the published rule). A receiver that still holds the old
answer about keys lets the thief use the new mandate under the proposed rule, and not under the
published one. When the new mandate's status stops the key, the thief is refused. -/
theorem new_mandate_after_theft :
    let fresh : Mandate := ⟨1, 11, 35, 100⟩
    ¬ acceptsByName (exSource 29) exMandate ⟨true, []⟩ ⟨1, 10, 2, 40, 40⟩ 40 ∧
    acceptsByName (exSource 29) fresh clear ⟨1, 10, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByKey (exSource 29) fresh clear ⟨1, 10, 2, 40, 40⟩ 40 ∧
    ¬ acceptsByName (exSource 29) fresh ⟨false, [10]⟩ ⟨1, 10, 2, 40, 40⟩ 40 := by decide

/-! ## 5. Who may change the keys behind the identifier -/

/-- A request to add an entry: who asks for it, and with which of the agent's keys, if any. -/
structure Change where
  entry : Entry
  byController : Bool
  withKey : Option Key

/-- Proposed (ID-4): only the controller of the name adds a key. A key of the agent is not enough. -/
def controllerOnly (_ : View) (ch : Change) : Bool := ch.byController

/-- The alternative: a key that the name already has may bring in the next one. -/
def keyIsEnough (v : View) (ch : Change) : Bool :=
  ch.byController || ch.withKey.any fun k => v.entries.any fun e =>
    e.key == k && e.name == ch.entry.name && !v.blocked.contains k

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

/-- **With `keyIsEnough` a theft outlives the stolen key.** The thief uses key 10 to add key 20.
Key 10 is then blocked, and the thief still uses the mandate. With `controllerOnly` it does not. -/
theorem stolen_key_brings_in_another :
    let v : View := ⟨[⟨10, 1, 0, 100⟩], []⟩
    let theft : Change := ⟨⟨20, 1, 0, 100⟩, false, some 10⟩
    let block (w : View) : View := { w with blocked := [10] }
    acceptsByName (block (step keyIsEnough v theft)) exMandate clear ⟨1, 20, 2, 60, 60⟩ 60 ∧
    ¬ acceptsByName (block (step controllerOnly v theft)) exMandate clear ⟨1, 20, 2, 60, 60⟩ 60 := by
  decide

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
can sign with. A key that the agent never showed is outside this. -/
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
