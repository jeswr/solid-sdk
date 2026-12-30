-- AUTHORED-BY Claude Opus 5.6
import Answerable.G4

/-!
# G-3. Admission on stated grounds

> Content reaches the core and memory only through the inbound gate. Content that no accepted source
> vouches for reaches the core, if at all, labeled as unstructured. The gates use a claim to support
> an action only when an accepted source signed it, for that kind of claim and purpose, it is fresh
> enough, and its terms can be kept. The one exception to that last rule is a statement a person chose
> to rely on for one action, after being told that nobody vouches for it.

"Accepted" is what the trust framework and the domain profile say (`Env.accepts`), and not whether
they are right to say it (ASM-6, ASM-7). Not modelled: replayed messages, the audience of a message,
the sender's own mandate, how a claim was made, and where an item came from: the gate has fixed its terms,
and the model doesn't say on what grounds.
-/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run : Run D}

/-- A source signed the claim that is accepted for this kind of claim, about this subject, for this
purpose. The terms of the claim can be kept, and allow the purpose. -/
def Vouched (env : Env D) (h : Run D) (c : Claim) (p : Purpose) : Prop :=
  (∃ t k, (⟨t, .sign c.source k (.claim c)⟩ : Entry D) ∈ h) ∧ env.accepts c.source c.kind c.about p = true
    ∧ env.canKeep c.terms.duties = true ∧ p ∈ c.terms.purposes

def FreshAt (env : Env D) (t : Time) (c : Claim) : Prop :=
  c.madeAt ≤ t ∧ t ≤ c.madeAt + env.maxAge c.kind

/-- A person chose to rely on the claim for this action. A statement of it had arrived when they were
asked. The one request that their approval answers shows this very action, which rests on the claim, and
lists the claim as one that nobody vouches for. The approval is exact, as in G-4. -/
def ChosenByPerson (env : Env D) (h : Run D) (t : Time) (c : Claim) (a : Action) : Prop :=
  env.mayRely c.kind = true ∧ ∃ m ap r, ExactlyApproved env h t m ap a ∧ Answers env h ap r
    ∧ a ∈ r.actions ∧ c ∈ r.unvouched ∧ ∃ t' t'' g, Occurs h g ⟨t'', .ask ap.approver r ap.covers⟩
      ∧ (⟨t', .arrive c⟩ : Entry D) ∈ g

/-- The first two sentences of G-3, for a whole run. -/
def G3Content (env : Env D) (run : Run D) : Prop :=
  ∀ h t c b, Occurs run h ⟨t, .give c b⟩ → b = true ∧ match c with
    | .claim c => ∃ p, Vouched env h c p
    | .raw _ labeled => labeled = true
    | .item i => ∃ t' terms inputs, (⟨t', .label i terms inputs⟩ : Entry D) ∈ h

/-- The rest of G-3, for a whole run. An action lists a claim for everything that the domain profile says
it depends on, and each claim that it lists has its ground. Ending access depends on no claim. -/
def G3Support (env : Env D) (run : Run D) : Prop :=
  ∀ h t x b, Occurs run h ⟨t, .act x b⟩ →
    ((∀ g, x.action.kind ≠ .endAccess g) → ∀ n ∈ env.needs x.action,
      ∃ c ∈ x.action.rests, c.kind = n.1 ∧ c.about = n.2)
    ∧ ∀ c ∈ x.action.rests,
      (Vouched env h c x.action.purpose ∧ FreshAt env t c) ∨ ChosenByPerson env h t c x.action

theorem admitted_vouched
    (f : follows env R run = true) (rk : R.keyLookup = true) (ra : R.accepted = true)
    (rt : R.keepTerms = true) (a14 : Unforgeable run) (a15 : KeysAreParties env run)
    {h : Run D} (o : h <:+ run) {t : Time} {c : Claim} {p : Purpose}
    (m : (⟨t, .admit c p⟩ : Entry D) ∈ h) : Vouched env h c p := by
  obtain ⟨a, g, rfl⟩ := List.append_of_mem m
  have oa : Occurs run g ⟨t, .admit c p⟩ := (List.suffix_append ..).trans o
  have st := step_of_follows f oa
  simp only [stepOk, ra, rt, req_true, Bool.and_eq_true] at st
  obtain ⟨_, t', k, _, _, sg⟩ := genuine f rk a14 a15 oa.suffix st.1.1.1
  exact ⟨⟨t', k, List.mem_append_right _ (List.mem_cons_of_mem _ sg.mem)⟩, st.1.1.2, st.2.1, by simpa using st.2.2⟩

theorem g3_content
    (f : follows env R run = true) (rk : R.keyLookup = true) (ra : R.accepted = true)
    (rt : R.keepTerms = true) (rg : R.admittedOnly = true) (rl : R.labeled = true)
    (ri : R.itemLabeled = true)
    (a1 : MediatedIn run) (a14 : Unforgeable run) (a15 : KeysAreParties env run) :
    G3Content env run := by
  intro h t c b o
  obtain rfl := a1 t c b o.mem
  refine ⟨rfl, ?_⟩
  have st := step_of_follows f o
  cases c with
  | item i =>
    simp only [stepOk, ri, req_true] at st
    obtain ⟨⟨t', ev⟩, hm, e⟩ := List.any_eq_true.1 st
    cases ev <;> simp only [Bool.false_eq_true] at e
    obtain rfl := of_decide_eq_true e
    exact ⟨t', _, _, mem_subset hm⟩
  | raw n l => simpa [stepOk, rl] using st
  | claim c =>
    simp only [stepOk, rg, req_true] at st
    obtain ⟨⟨t', ev⟩, hm, e⟩ := List.any_eq_true.1 st
    cases ev <;> simp only [Bool.false_eq_true] at e
    rename_i c' p
    obtain rfl := of_decide_eq_true e
    exact ⟨p, admitted_vouched f rk ra rt a14 a15 o.suffix (mem_subset hm)⟩

theorem g3_support
    (f : follows env R run = true) (rk : R.keyLookup = true) (ra : R.accepted = true)
    (rt : R.keepTerms = true) (rf : R.fresh = true) (ru : R.support = true)
    (rs : R.endAccess = true)
    (rn : R.named = true) (rv : R.approver = true) (re : R.exact = true)
    (rx : R.approvalExpiry = true) (ro : R.once = true) (rb : R.builtFromAction = true)
    (rp' : R.oneOrPair = true) (rq : R.pairOrder = true) (rj : R.newRequest = true)
    (rw' : R.showArrived = true) (rl : R.needed = true)
    (a1 : Mediated run) (a8 : StateKept run) (a9 : ClockTrue env) (a10 : DevicesHonest run)
    (a14 : Unforgeable run) (a14' : DigestExact env) (a15 : KeysAreParties env run) :
    G3Support env run := by
  intro h t x b o
  obtain rfl := a1 t x b o.mem
  have ck := act_checked f o
  simp only [actOk, Bool.and_eq_true] at ck
  replace ck := ck.2
  have lists : listsNeeded env x.action = true → ∀ n ∈ env.needs x.action,
      ∃ c ∈ x.action.rests, c.kind = n.1 ∧ c.about = n.2 := by
    intro s n hn
    simpa using List.any_eq_true.1 (List.all_eq_true.1 s n hn)
  have use : supported env R (mem h) (env.clock t) x = true → ∀ c ∈ x.action.rests,
      (Vouched env h c x.action.purpose ∧ FreshAt env t c) ∨ ChosenByPerson env h t c x.action := by
    intro s c hc
    have s := List.all_eq_true.1 s c hc
    simp only [rf, req_true, a9 t, Bool.or_eq_true, Bool.and_eq_true] at s
    rcases s with ⟨ad, fr⟩ | s
    · obtain ⟨⟨t', ev⟩, hm, e⟩ := List.any_eq_true.1 ad
      cases ev <;> simp only [Bool.false_eq_true] at e
      simp only [Bool.and_eq_true, decide_eq_true_eq] at e
      obtain ⟨rfl, rfl⟩ := e
      simp only [freshAt, Bool.and_eq_true, decide_eq_true_eq] at fr
      exact .inl ⟨admitted_vouched f rk ra rt a14 a15 o.suffix (mem_subset hm), fr⟩
    · split at s
      · rename_i m ap hb
        simp only [Bool.and_eq_true] at s
        have ex := g4_exact_approval f rk rn rv re rx ro rb rp' rq rj a8 a9 a10 a14 a14' a15 h t x m ap o hb
        have may := s.2
        obtain ⟨r, an, ha, _⟩ := ex.shown
        have hr : c ∈ r.unvouched := by rw [← an.2.2.2.1]; simpa using s.1
        obtain ⟨t₁, _, _, _, g, g', sg, di, ask⟩ := an.1
        obtain ⟨g₁, oa⟩ := List.append_of_mem (sg.sub (di.sub ask))
        obtain ⟨g₂, rfl⟩ := oa
        have oa : Occurs (g₁ ++ _ :: g₂) g₂ ⟨t₁, .ask ap.approver r ap.covers⟩ := List.suffix_append ..
        have st := step_of_follows f (oa.trans o.suffix)
        simp only [stepOk, rw', req_true, Bool.and_eq_true] at st
        obtain ⟨⟨t', ev⟩, hm, e⟩ := List.any_eq_true.1 (List.all_eq_true.1 st.2 c hr)
        obtain rfl : ev = .arrive c := of_decide_eq_true e
        exact .inr ⟨may, m, ap, r, ex, an, ha, hr, t', t₁, g₂, oa, mem_subset hm⟩
      · exact absurd s (by simp)
  cases hb : x.basis with
  | endAccess =>
    simp only [hb, rs, req_true, endAccessOk] at ck
    split at ck
    · rename_i g hk
      simp only [Bool.and_eq_true, List.isEmpty_iff] at ck
      exact ⟨fun no => absurd hk (no g), fun c hc => by rw [ck.1.1.2] at hc; cases hc⟩
    · exact absurd ck (by simp)
  | publicRead => simp only [hb, ru, rl, req_true, Bool.and_eq_true] at ck; exact ⟨fun _ => lists ck.2.2, use ck.2.1⟩
  | mandate m => simp only [hb, ru, rl, req_true, Bool.and_eq_true] at ck; exact ⟨fun _ => lists ck.1.1.2.2, use ck.1.1.2.1⟩
  | approved m ap => simp only [hb, ru, rl, req_true, Bool.and_eq_true] at ck; exact ⟨fun _ => lists ck.1.2.2, use ck.1.2.1⟩

end Answerable
