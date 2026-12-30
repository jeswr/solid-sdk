-- AUTHORED-BY Claude Opus 5.6
import Answerable.G4

/-!
# G-2. Release under terms, for labeled items

> Every item that the gate can identify as labeled goes only to an established recipient, for a stated
> purpose its terms allow, and carries terms at least as strict. Free text written by the core leaves
> without approval only when every item the core has read for the task could itself be sent to that
> recipient for that purpose. This does not cover a value the core restates or what a host reads.

An item that was derived from others counts with the terms of all of them (DER-22). Not modelled:
inputs whose terms grant lighter ones for a derivation, whether the purpose needs the item
(CORE-OUT-4), the one item that a prose answer replies to (UNS-9), and separate contexts for separate
tasks: the whole run counts as one task, which is stricter. Every claim that the core has read counts.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- In `h`, item `i` carries the terms `t`: its own, or those of something it was derived from. -/
inductive Carries : Run D → Nat → Terms → Prop where
  | own {h : Run D} {s : Time} {i : Nat} {t : Terms} {ins : List Nat} :
      (⟨s, .label i t ins⟩ : Entry D) ∈ h → Carries h i t
  | derived {h g : Run D} {s : Time} {i j : Nat} {t t₀ : Terms} {ins : List Nat} :
      Occurs h g ⟨s, .label i t ins⟩ → j ∈ ins → Carries g j t₀ → Carries h i t₀

theorem Terms.atLeast_iff {s t : Terms} : s.atLeast t = true ↔
    (∀ r ∈ s.recipients, r ∈ t.recipients) ∧ (∀ p ∈ s.purposes, p ∈ t.purposes)
      ∧ ∀ d ∈ t.duties, d ∈ s.duties := by
  simp [Terms.atLeast, and_assoc]

theorem Terms.atLeast_refl (t : Terms) : t.atLeast t = true :=
  Terms.atLeast_iff.2 ⟨fun _ h => h, fun _ h => h, fun _ h => h⟩

theorem Terms.atLeast_trans {a b c : Terms} (h : a.atLeast b = true) (k : b.atLeast c = true) :
    a.atLeast c = true := by
  obtain ⟨h₁, h₂, h₃⟩ := Terms.atLeast_iff.1 h
  obtain ⟨k₁, k₂, k₃⟩ := Terms.atLeast_iff.1 k
  exact Terms.atLeast_iff.2 ⟨fun _ m => k₁ _ (h₁ _ m), fun _ m => k₂ _ (h₂ _ m),
    fun _ m => h₃ _ (k₃ _ m)⟩

/-- What stricter terms allow, laxer terms allow too. -/
theorem Terms.allows_of_atLeast {s t : Terms} {r : Party} {p : Purpose} (h : s.atLeast t = true)
    (a : s.allows r p = true) : t.allows r p = true := by
  obtain ⟨h₁, h₂, _⟩ := Terms.atLeast_iff.1 h
  simp only [Terms.allows, Bool.and_eq_true, List.contains_iff_mem] at a ⊢
  exact ⟨h₁ _ a.1, h₂ _ a.2⟩

theorem labels_iff {M : Run D} {i : Nat} {test : Terms → Bool} :
    labels M i test = true ↔ ∀ s t ins, (⟨s, .label i t ins⟩ : Entry D) ∈ M → test t = true := by
  simp only [labels, List.all_eq_true]
  constructor
  · intro h s t ins m; simpa using h _ m
  · rintro h ⟨s, ev⟩ m
    cases ev with
    | label i' t ins =>
      by_cases e : i' = i
      · subst e; simp [h s t ins m]
      · simp [e]
    | _ => rfl

/-- Through any number of derivations, an item keeps a label at least as strict as what it carries. -/
theorem carried_label (f : follows env R run = true) (rd : R.derive_ = true) (a8 : StateKept run)
    {h : Run D} {i : Nat} {t₀ : Terms} (c : Carries h i t₀) (o : h <:+ run) :
    ∃ s t ins, (⟨s, .label i t ins⟩ : Entry D) ∈ h ∧ t.atLeast t₀ = true := by
  induction c with
  | own m => exact ⟨_, _, _, m, Terms.atLeast_refl _⟩
  | @derived h g s i j t t₀ ins oc hj _ ih =>
    have og : Occurs run g _ := oc.trans o
    obtain ⟨s', t', ins', m, le⟩ := ih og.suffix
    have st := step_of_follows f og
    simp only [stepOk, rd, req_true] at st
    have := labels_iff.1 (List.all_eq_true.1 st j hj) s' t' ins'
      ((mem_mem_iff (a8.sub og.suffix)).2 ⟨m, rfl⟩)
    exact ⟨s, t, ins, oc.mem, Terms.atLeast_trans this le⟩

/-- The first sentence of G-2, for a whole run. -/
def G2Items (env : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ → ∀ c ∈ x.action.items,
    env.recipientOk x.action.to_ x.action.purpose = true ∧
      ∀ t₀, Carries h c.item t₀ →
        t₀.allows x.action.to_ x.action.purpose = true ∧ c.terms.atLeast t₀ = true

/-- The second sentence of G-2, for a whole run. For each release with a populated text field and no
`ExactlyApproved` witness, the recorded labels of items previously given to the core or memory, and the
terms of claims previously given there, permit the recipient and purpose, and the preceding history has no
raw-content give event. -/
def G2Text (env : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ → x.action.text ≠ none →
    (¬ ∃ m ap, ExactlyApproved env h t m ap x.action) →
      (∀ s i g t₀, (⟨s, .give (.item i) g⟩ : Entry D) ∈ h → Carries h i t₀ →
        t₀.allows x.action.to_ x.action.purpose = true)
      ∧ (∀ s c g, (⟨s, .give (.claim c) g⟩ : Entry D) ∈ h →
        c.terms.allows x.action.to_ x.action.purpose = true)
      ∧ ∀ s n l g, (⟨s, .give (.raw n l) g⟩ : Entry D) ∉ h

theorem g2_items
    (f : follows env R run = true) (rc : R.recipient = true) (ri : R.itemTerms = true)
    (rt : R.attach = true) (rd : R.derive_ = true) (rr : R.bareRead = true)
    (rs : R.endAccess = true) (a1 : Mediated run) (a8 : StateKept run) : G2Items env run := by
  intro h t x b o c hc
  obtain rfl := a1 t x b o.mem
  have ck := act_checked f o
  simp only [actOk, Bool.and_eq_true] at ck
  replace ck := ck.2
  have bare : x.action.bare = true → False := by
    intro hb
    simp only [Action.bare, Bool.and_eq_true, List.isEmpty_iff] at hb
    rw [hb.1.1] at hc; cases hc
  have main : ∀ m, mandateOk env R (mem h) (env.clock t) m x.run x.action = true →
      itemsOk R (mem h) x.action = true →
        env.recipientOk x.action.to_ x.action.purpose = true ∧ ∀ t₀, Carries h c.item t₀ →
          t₀.allows x.action.to_ x.action.purpose = true ∧ c.terms.atLeast t₀ = true := by
    intro m mo io
    simp only [mandateOk, rc, req_true, Bool.and_eq_true] at mo
    refine ⟨mo.2, fun t₀ ca => ?_⟩
    obtain ⟨s, tl, ins, hm, le⟩ := carried_label f rd a8 ca o.suffix
    have := labels_iff.1 (List.all_eq_true.1 io c hc) s tl ins
      ((mem_mem_iff (a8.sub o.suffix)).2 ⟨hm, rfl⟩)
    simp only [ri, rt, req_true, Bool.and_eq_true] at this
    exact ⟨Terms.allows_of_atLeast le this.1, Terms.atLeast_trans this.2 le⟩
  cases hb : x.basis with
  | mandate m =>
    simp only [hb, Bool.and_eq_true] at ck
    exact main m ck.1.1.1.1.2 ck.1.2
  | approved m ap =>
    simp only [hb, Bool.and_eq_true] at ck
    exact main m ck.1.1.1.2 ck.2
  | publicRead =>
    simp only [hb, rr, req_true, Bool.and_eq_true] at ck
    exact (bare ck.1.2.1.2).elim
  | endAccess =>
    simp only [hb, rs, req_true, endAccessOk] at ck
    split at ck
    · simp only [Bool.and_eq_true] at ck; exact (bare ck.1.1.1.1).elim
    · exact absurd ck (by simp)

theorem g2_text
    (f : follows env R run = true) (rx : R.context = true) (rd : R.derive_ = true)
    (rr : R.bareRead = true) (rs : R.endAccess = true)
    -- what makes an approval count (G-4)
    (rk : R.keyLookup = true) (rn : R.named = true)
    (ra : R.approver = true) (re : R.exact = true) (rv : R.approvalExpiry = true)
    (ro : R.once = true) (rb : R.builtFromAction = true) (rp : R.oneOrPair = true)
    (rq : R.pairOrder = true) (rj : R.newRequest = true)
    (a1 : Mediated run) (a1' : MediatedIn run) (a8 : StateKept run) (a9 : ClockTrue env)
    (a10 : DevicesHonest run) (a14 : Unforgeable run) (a14' : DigestExact env)
    (a15 : KeysAreParties env run) : G2Text env run := by
  intro h t x b o ht na
  obtain rfl := a1 t x b o.mem
  have ck := act_checked f o
  simp only [actOk, Bool.and_eq_true] at ck
  replace ck := ck.2
  have bare : x.action.bare = true → False := by
    intro hb
    simp only [Action.bare, Bool.and_eq_true, Option.isNone_iff_eq_none] at hb
    exact ht hb.1.2
  cases hb : x.basis with
  | mandate m =>
    simp only [hb, rx, req_true, Bool.and_eq_true, Bool.or_eq_true, Option.isNone_iff_eq_none,
      ht, false_or] at ck
    have cl := List.all_eq_true.1 ck.2
    have inMem : ∀ {s c g}, (⟨s, .give c g⟩ : Entry D) ∈ h → (⟨s, .give c true⟩ : Entry D) ∈ mem h := by
      intro s c g hm
      obtain rfl := a1' s c g (o.sub hm)
      exact (mem_mem_iff (a8.sub o.suffix)).2 ⟨hm, rfl⟩
    refine ⟨fun s i g t₀ hm ca => ?_, fun s c g hm => by simpa using cl _ (inMem hm),
      fun s n l g hm => ?_⟩
    · obtain ⟨s', tl, ins, hl, le⟩ := carried_label f rd a8 ca o.suffix
      have := labels_iff.1 (cl _ (inMem hm)) s' tl ins
        ((mem_mem_iff (a8.sub o.suffix)).2 ⟨hl, rfl⟩)
      exact Terms.allows_of_atLeast le this
    · exact absurd (cl _ (inMem hm)) (by simp)
  | approved m ap =>
    exact (na ⟨m, ap, g4_exact_approval f rk rn ra re rv ro rb rp rq rj a8 a9 a10 a14 a14' a15 h t x m
      ap o hb⟩).elim
  | publicRead =>
    simp only [hb, rr, req_true, Bool.and_eq_true] at ck
    exact (bare ck.1.2.1.2).elim
  | endAccess =>
    simp only [hb, rs, req_true, endAccessOk] at ck
    split at ck
    · simp only [Bool.and_eq_true] at ck; exact (bare ck.1.1.1.1).elim
    · exact absurd ck (by simp)

end Answerable
