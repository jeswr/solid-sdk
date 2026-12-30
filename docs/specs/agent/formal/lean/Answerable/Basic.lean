-- AUTHORED-BY Claude Opus 5.6
import Answerable.Model

/-! # Lemmas that every proof uses -/

namespace Answerable
variable {D : Type} [DecidableEq D] {env : Env D} {R : Rules} {run h g : Run D} {e : Entry D}

theorem Occurs.mem (o : Occurs run h e) : e ∈ run := o.subset (List.mem_cons_self ..)

theorem Occurs.sub (o : Occurs run h e) {x : Entry D} (hx : x ∈ h) : x ∈ run :=
  o.subset (List.mem_cons_of_mem _ hx)

/-- An event of the past occurred too, and its own past is part of ours. -/
theorem Occurs.earlier (o : Occurs run h e) {x : Entry D} (hx : x ∈ h) :
    ∃ g, Occurs run g x ∧ g <:+ h ∧ (∀ y ∈ g, y ∈ h) := by
  obtain ⟨a, b, rfl⟩ := List.append_of_mem hx
  have s : (x :: b) <:+ (a ++ x :: b) := List.suffix_append ..
  exact ⟨b, (s.trans (List.suffix_cons ..)).trans o, (List.suffix_cons ..).trans s,
    fun y hy => by simp [hy]⟩

theorem Occurs.time_le (ord : Ordered run) (o : Occurs run h e) {x : Entry D} (hx : x ∈ h) :
    x.time ≤ e.time :=
  (List.pairwise_cons.1 (ord.sublist o.sublist)).1 x hx

/-- An agent that follows the rules does so at every step. -/
theorem step_of_follows (f : follows env R run = true) (o : Occurs run h e) :
    stepOk env R h e = true := by
  induction run with
  | nil => simp [Occurs] at o
  | cons a as ih =>
    simp only [follows, Bool.and_eq_true] at f
    rcases List.suffix_cons_iff.1 o with heq | hs
    · cases heq; exact f.1
    · exact ih f.2 hs

theorem StateKept.sub (k : StateKept run) (s : h <:+ run) : StateKept h :=
  fun t n hm => k t n (s.subset hm)

theorem Occurs.suffix (o : Occurs run h e) : h <:+ run := (List.suffix_cons ..).trans o

/-- With its state kept, the agent remembers exactly what its gates saw. -/
theorem mem_eq (k : StateKept h) : mem h = h.filter fun e => seen e.ev := by
  induction h with
  | nil => rfl
  | cons a as ih =>
    have k' : StateKept as := k.sub (List.suffix_cons ..)
    obtain ⟨t, ev⟩ := a
    cases ev with
    | restore n => exact absurd (List.mem_cons_self ..) (k t n)
    | _ => simp [mem, ih k', List.filter_cons]

theorem mem_mem_iff (k : StateKept h) : e ∈ mem h ↔ e ∈ h ∧ seen e.ev = true := by
  rw [mem_eq k, List.mem_filter]

/-- Whatever happened to its state, the agent never remembers something that didn't happen. -/
theorem mem_subset : e ∈ mem h → e ∈ h := by
  induction h with
  | nil => exact id
  | cons a as ih =>
    obtain ⟨t, ev⟩ := a
    intro m
    cases ev with
    | restore n => exact List.mem_cons_of_mem _ (ih (List.mem_of_mem_drop m))
    | _ =>
      simp only [mem] at m
      split at m
      · rcases List.mem_cons.1 m with rfl | m
        · exact List.mem_cons_self ..
        · exact List.mem_cons_of_mem _ (ih m)
      · exact List.mem_cons_of_mem _ (ih m)

/-- Of two events that happened, one is in the past of the other. -/
theorem one_first {x y : Entry D} (hx : x ∈ h) (hy : y ∈ h) (ne : x ≠ y) :
    (∃ g, Occurs h g x ∧ y ∈ g) ∨ ∃ g, Occurs h g y ∧ x ∈ g := by
  obtain ⟨a, b, rfl⟩ := List.append_of_mem hx
  rcases List.mem_append.1 hy with m | m
  · obtain ⟨c, d, rfl⟩ := List.append_of_mem m
    exact .inr ⟨d ++ x :: b, by simp [Occurs], by simp⟩
  · rcases List.mem_cons.1 m with rfl | m
    · exact absurd rfl ne
    · exact .inl ⟨b, List.suffix_append .., m⟩

theorem mem_ledger {x : Act D} : x ∈ ledger h → ∃ t, (⟨t, .decide x⟩ : Entry D) ∈ h := by
  induction h with
  | nil => intro m; cases m
  | cons a as ih =>
    obtain ⟨t, ev⟩ := a
    intro m
    have up : (∃ t, (⟨t, .decide x⟩ : Entry D) ∈ as) →
        ∃ t', (⟨t', .decide x⟩ : Entry D) ∈ (⟨t, ev⟩ :: as : Run D) :=
      fun ⟨t', q⟩ => ⟨t', List.mem_cons_of_mem _ q⟩
    cases ev with
    | wipe => cases m
    | decide y =>
      rcases List.mem_cons.1 m with rfl | m
      · exact ⟨t, List.mem_cons_self ..⟩
      · exact up (ih m)
    | _ => exact up (ih m)

theorem verified_iff {M : Run D} {n : Party} {s : Statement D} :
    verified M n s = true ↔ ∃ t k, (⟨t, .verify n k s⟩ : Entry D) ∈ M := by
  simp only [verified, List.any_eq_true]
  constructor
  · rintro ⟨⟨t, ev⟩, m, p⟩
    cases ev <;> simp at p
    obtain ⟨rfl, rfl⟩ := p
    exact ⟨t, _, m⟩
  · rintro ⟨t, k, m⟩
    exact ⟨_, m, by simp⟩

theorem statusKeyOk_iff {M : Run D} {m : Mandate} {k : Key} :
    statusKeyOk M m k = true ↔ StatusKeyOf M m k := by
  simp only [statusKeyOk, StatusKeyOf, Bool.or_eq_true, decide_eq_true_eq, List.any_eq_true]
  refine or_congr_right ⟨?_, fun ⟨t, m⟩ => ⟨_, m, by simp⟩⟩
  rintro ⟨⟨t, ev⟩, m, p⟩
  cases ev <;> simp at p
  obtain ⟨⟨rfl, rfl⟩, rfl⟩ := p
  exact ⟨t, m⟩

theorem StatusKeyOf.mono {g h : Run D} {m : Mandate} {k : Key} (s : StatusKeyOf g m k)
    (sub : ∀ e ∈ g, e ∈ h) : StatusKeyOf h m k :=
  s.imp_right fun ⟨t, m⟩ => ⟨t, sub _ m⟩

/-- **Authenticity.** What the gate verified as signed by a party was signed by that party, before.
This is where the key lookup (CORE-IN-1), ASM-14 and ASM-15 come together. -/
theorem genuine (f : follows env R run = true) (rk : R.keyLookup = true)
    (uf : Unforgeable run) (ks : KeysAreParties env run)
    (o : h <:+ run) {n : Party} {s : Statement D} (v : verified (mem h) n s = true) :
    ∃ t t' k g, (⟨t, .verify n k s⟩ : Entry D) ∈ h ∧ Occurs h g ⟨t', .sign n k s⟩ := by
  obtain ⟨t, k, m⟩ := verified_iff.1 v
  have mh := mem_subset m
  obtain ⟨a, b, rfl⟩ := List.append_of_mem mh
  have oc : Occurs run b ⟨t, .verify n k s⟩ := (List.suffix_append ..).trans o
  obtain ⟨t', q, sg⟩ := uf b t k s (.inl ⟨n, oc⟩)
  have st := step_of_follows f oc
  simp only [stepOk, rk, req_true] at st
  obtain rfl := ks b t n k s oc st t' q s sg
  obtain ⟨c, g, rfl⟩ := List.append_of_mem sg
  exact ⟨t, t', k, g, mh, ((List.suffix_append ..).trans (List.suffix_cons ..)).trans
    (List.suffix_append ..)⟩

/-- What the outbound gate established for an action that went through it. -/
theorem act_checked (f : follows env R run = true) {t : Time} {x : Act D}
    (o : Occurs run h ⟨t, .act x true⟩) : actOk env R h (env.clock t) x = true :=
  step_of_follows f o

end Answerable
