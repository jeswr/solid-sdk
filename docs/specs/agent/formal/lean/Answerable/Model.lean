-- AUTHORED-BY Claude Opus 5.6
/-!
# What a run is, and what an agent that follows the clauses may do

A run is a list of events, **newest first**. `e :: h` says that `e` happened and that `h` is
everything that happened before it. A run mixes three kinds of event:

* what people and other agents do in the world (`sign`, `display`);
* what the gates of one agent do (`verify`, `admit`, `ask`, `decide`, `act`, ...);
* what goes wrong with the parts that are trusted (`act` or `give` past the gate, `restore`,
  `wipe`).

The core is not trusted, so nothing here limits what it proposes. The network and the other
parties are not trusted either: a gate can be handed any statement at any time, and the
only question is which ones it verifies.

The rules an agent follows are switches (`Rules`). A guarantee names the switches it needs, and a
counterexample turns one of them off. The things a guarantee assumes about the world are separate
propositions (section "Assumptions"), one for each assumption of `07-threat-model.md`, section 5.1,
that can fail in this model. What the model leaves out is in `README.md`.
-/

namespace Answerable

/-- The identifier of a person, an organization or an agent. -/
abbrev Party := Nat
/-- A signing key. -/
abbrev Key := Nat
abbrev Time := Nat
abbrev Purpose := Nat

/-! ## Data -/

/-- Terms on an item of data: who may get it, for which purposes, and the duties that go with it. -/
structure Terms where
  recipients : List Party
  purposes : List Purpose
  duties : List Nat
deriving DecidableEq, Repr

def Terms.allows (t : Terms) (to_ : Party) (p : Purpose) : Bool :=
  t.recipients.contains to_ && t.purposes.contains p

/-- `s` is at least as strict as `t`: it allows no more, and keeps every duty. -/
def Terms.atLeast (s t : Terms) : Bool :=
  s.recipients.all t.recipients.contains && s.purposes.all t.purposes.contains
    && t.duties.all s.duties.contains

/-- An item of data in an outgoing message, with the terms attached to it. -/
structure Carried where
  item : Nat
  terms : Terms
deriving DecidableEq, Repr

/-- A claim: who states it, what kind it is, who or what it is about, what it says, when it was made and
the terms that come with it. -/
structure Claim where
  source : Party
  kind : Nat
  about : Nat
  value : Nat
  madeAt : Time
  terms : Terms
deriving DecidableEq, Repr

inductive Kind where
  /-- Any action a mandate can name: send, pay, accept, ... -/
  | named (n : Nat)
  /-- Giving someone access until a time. The number names the grant of access. -/
  | giveAccess (grant : Nat) (until_ : Time)
  /-- Ending access that was given. -/
  | endAccess (grant : Nat)
  /-- Accepting an offer. -/
  | accept (offer : Nat)
  /-- Delivering what an accepted offer needs. -/
  | deliver (offer : Nat)
  /-- A read that has no effect beyond asking. -/
  | publicRead
deriving DecidableEq, Repr

/-- An action as it would be carried out (CORE-E-5). `rests` lists the claims it is
proposed on. `lasting` marks an action with lasting effect. -/
structure Action where
  kind : Kind
  to_ : Party
  object : Nat
  amount : Nat
  purpose : Purpose
  items : List Carried
  text : Option Nat
  rests : List Claim
  lasting : Bool
deriving DecidableEq, Repr

/-- The action has no items, no text and no amount. What its object tells is for `Env.plain`. -/
def Action.bare (a : Action) : Bool :=
  a.items.isEmpty && a.text.isNone && a.amount == 0

/-! ## Mandates and approvals -/

/-- One permission of a mandate. A field that is `none` was left unnamed. -/
structure Grant where
  kind : Kind
  to_ : Option Party
  object : Option Nat
  maxAmount : Option Nat
  purpose : Option Purpose
  /-- The action needs no approval. -/
  outright : Bool
  /-- Who may approve it: the principal, or people the mandate names. -/
  approvers : List Party
deriving DecidableEq, Repr

structure Mandate where
  id : Nat
  principal : Party
  agent : Party
  grants : List Grant
  prohibits : List Kind
  starts : Time
  ends : Time
  budget : Nat
  statusKey : Option Key
deriving DecidableEq, Repr

/-- What an approver is shown: the actions, and statements that nobody vouches for (RL-8). One
request shows two actions when one approval covers an acceptance and its delivery (CORE-E-7). -/
structure Request where
  id : Nat
  actions : List Action
  unvouched : List Claim
deriving DecidableEq, Repr

/-- What one approval may cover (CORE-E-7): one action, or accepting an offer and delivering what that
offer needs. -/
def oneOrPair : List Action → Bool
  | [_] => true
  | [a, b] => match a.kind, b.kind with
      | .accept o, .deliver o' => decide (o = o')
      | _, _ => false
  | _ => false

variable {D : Type} [DecidableEq D]

/-- An approval, bound to actions by digest. `request` is the identifier of the question it answers, and
`relies` holds the statements that the person was told nobody vouches for. -/
structure Approval (D : Type) where
  request : Nat
  approver : Party
  covers : List D
  relies : List Claim
  expires : Time
deriving DecidableEq, Repr

/-- What can be signed. -/
inductive Statement (D : Type) where
  | mandate (m : Mandate)
  | approval (ap : Approval D)
  | stop
  /-- A status answer that says the mandate is withdrawn. The mandate stands for its digest, here and in
  the next one. -/
  | withdraw (m : Mandate)
  /-- A status answer that says the mandate is in force. -/
  | inForce (m : Mandate) (madeAt expires : Time)
  /-- The principal asks for access to end. -/
  | endAccess (grant : Nat)
  | claim (c : Claim)
deriving DecidableEq, Repr

/-! ## Events -/

/-- What the agent relies on for one action. -/
inductive Basis (D : Type) where
  | mandate (m : Mandate)
  | approved (m : Mandate) (ap : Approval D)
  | publicRead
  | endAccess
deriving DecidableEq, Repr

/-- One action as the gate releases it, with the identifier of its gate run (CORE-C-1d). -/
structure Act (D : Type) where
  run : Nat
  action : Action
  basis : Basis D
deriving DecidableEq, Repr

/-- What reaches the core or memory. -/
inductive Content where
  | item (i : Nat)
  | claim (c : Claim)
  /-- Content that no accepted source vouches for, and whether it is labeled as unstructured. -/
  | raw (n : Nat) (labeled : Bool)
deriving DecidableEq, Repr

inductive Event (D : Type) where
  /-- A party makes a signature with a key. -/
  | sign (by_ : Party) (key : Key) (s : Statement D)
  /-- A person's device shows them a request. -/
  | display (to_ : Party) (r : Request)
  /-- The gate accepts a statement as signed by the named party with this key. -/
  | verify (name : Party) (key : Key) (s : Statement D)
  /-- The gate accepts an answer about the status of a mandate, signed with this key. -/
  | status (m : Mandate) (key : Key) (s : Statement D)
  /-- A statement of the claim reaches the gate, from anyone. -/
  | arrive (c : Claim)
  /-- The gate admits a claim for a purpose. -/
  | admit (c : Claim) (p : Purpose)
  /-- The gate fixes terms on an item. `inputs` names the items it was derived from. -/
  | label (item : Nat) (t : Terms) (inputs : List Nat)
  /-- Content reaches the core or memory. -/
  | give (c : Content) (viaGate : Bool)
  /-- The core proposes an action, or a decision is taken up again after a hold (AU-7a). The model uses a
  decision identifier shared by the linked proposals, resumptions and release. CORE-C-1d gives a resumed
  evaluation a new gate-run identifier. The model has no mapping between those identifiers or event for
  fetching again on resumption. -/
  | propose (run : Nat) (a : Action)
  /-- The gate asks an approver. `bound` holds the digests that the approval will cover. -/
  | ask (to_ : Party) (r : Request) (bound : List D)
  /-- The decision to act is written to the record. -/
  | decide (x : Act D)
  /-- An action happens. -/
  | act (x : Act D) (viaGate : Bool)
  /-- The gate notes, from the results in its own record, that the action a grant of access was made for
  did not complete. A report from somebody else is no such event. -/
  | unfinished (grant : Nat)
  /-- The gate learns that the offer was withdrawn, the acceptance refused, or the agreement ended. -/
  | offerEnded (offer : Nat)
  /-- The agent's state goes back by this many events, for example from an old backup. -/
  | restore (n : Nat)
  /-- The record store loses what it holds. -/
  | wipe
deriving DecidableEq, Repr

structure Entry (D : Type) where
  time : Time
  ev : Event D
deriving DecidableEq, Repr

abbrev Run (D : Type) := List (Entry D)

/-- `Occurs run h e`: in `run`, `e` happened, and `h` is what happened before it. -/
def Occurs (run h : Run D) (e : Entry D) : Prop := (e :: h) <:+ run

/-! ## The agent's own view -/

/-- What the gates see. They don't see a signature being made, a screen, or anything that goes
past them. -/
def seen : Event D → Bool
  | .sign .. | .display .. | .restore .. | .wipe => false
  | .act _ g => g
  | .give _ g => g
  | _ => true

/-- What the agent's state holds (ASM-8). -/
def mem : Run D → Run D
  | [] => []
  | e :: h =>
    match e.ev with
    | .restore n => (mem h).drop n
    | _ => if seen e.ev then e :: mem h else mem h

/-- What the record holds: the decisions to act (ASM-12). -/
def ledger : Run D → List (Act D)
  | [] => []
  | e :: h =>
    match e.ev with
    | .wipe => []
    | .decide x => x :: ledger h
    | _ => ledger h

/-- What a deployment and a configuration fix. -/
structure Env (D : Type) where
  /-- The agent and its principal. -/
  self : Party
  principal : Party
  /-- The digest of an action. -/
  digest : Action → D
  /-- What the gate's clock shows at a true time. -/
  clock : Time → Time
  /-- The identity profile: at this time, this key is the key of this name. -/
  gives : Party → Key → Time → Bool
  /-- The trust framework and the domain profile. -/
  accepts : (source : Party) → (kind about : Nat) → Purpose → Bool
  /-- The kinds of claim, and about whom, that the domain profile says an action depends on. The gate
  works this out from the action. -/
  needs : Action → List (Nat × Nat)
  recipientOk : Party → Purpose → Bool
  /-- The object of an action, the address of a read included, tells nothing of the principal's. How the
  gate establishes that is not modelled. -/
  plain : Nat → Bool
  maxAge : Nat → Nat
  canKeep : List Nat → Bool
  /-- The kinds of claim a person may choose to rely on (RL-8). -/
  mayRely : Nat → Bool

/-! ## The rules, as switches -/

/-- Each switch is one obligation. `true` means that the agent meets it. -/
structure Rules where
  /-- CORE-E-1, CORE-IN-1: the key is found through the identity profile. -/
  keyLookup : Bool := true
  /-- CORE-E-4: a verified mandate of the principal, for this agent. This is the agent's own mandate. -/
  mandateVerified : Bool := true
  /-- CORE-E-4: the mandate has started and has not ended. -/
  mandateWindow : Bool := true
  /-- CORE-E-13: what a grant leaves unnamed is not granted. -/
  named : Bool := true
  /-- CORE-E-4: a prohibited action is not taken. -/
  prohibited : Bool := true
  /-- CORE-E-11, CORE-OUT-6: the limits. -/
  limits : Bool := true
  /-- CORE-E-4, CORE-OUT-3: the recipient is established and accepted. -/
  recipient : Bool := true
  /-- CORE-E-5, CORE-OUT-13: a public read carries nothing of the principal's, its address included. -/
  bareRead : Bool := true
  /-- CORE-E-7, CORE-OUT-7: the approval is verified and comes from an approver of the mandate. -/
  approver : Bool := true
  /-- CORE-E-7: the approval is bound to the exact action by digest. -/
  exact : Bool := true
  /-- CORE-E-7: the approval has not expired. -/
  approvalExpiry : Bool := true
  /-- CORE-E-7: the approval has not been used for this action before. -/
  once : Bool := true
  /-- CORE-OUT-7, UNS-19, in part: the digests that an approval will cover are those of the actions in
  the request. That the gate wrote the request, with the rule that asks for it, isn't modelled. -/
  builtFromAction : Bool := true
  /-- CORE-E-7: one approval covers one action, or an acceptance and its delivery. -/
  oneOrPair : Bool := true
  /-- CORE-E-7: under one approval the delivery comes after the acceptance, and lapses when the offer or
  the agreement ends. -/
  pairOrder : Bool := true
  /-- Each ask needs an unused ID. A second ask with the identical request is rejected too. CORE-M-2 only
  gives a message an identifier that is unique for its sender. -/
  newRequest : Bool := true
  /-- RL-8, CORE-OUT-15: a request only lists statements that arrived. -/
  showArrived : Bool := true
  /-- CORE-E-4, CORE-OUT-9: the decision is in the record first. -/
  recordFirst : Bool := true
  /-- CORE-C-1d: one gate run releases at most one action. -/
  oneRun : Bool := true
  /-- CORE-E-11, CORE-OUT-10: a stopped agent takes no action. -/
  stop : Bool := true
  /-- CORE-E-11: which access may be ended without a mandate in force. -/
  endAccess : Bool := true
  /-- CORE-S-2, AU-7: a withdrawal that was accepted as a status event counts. -/
  withdrawn : Bool := true
  /-- AU-7, as `mandate-signed` fills it: a status answer is signed with the status key of the mandate, or
  with the key that the mandate's own signature verifies with. -/
  statusKey : Bool := true
  /-- AU-7a: a status answer made after this decision began or was taken up again, for an action with
  lasting effect. -/
  statusFresh : Bool := true
  /-- CORE-IN-4, CORE-IN-5: a claim is admitted only from a source that signed it, and is accepted for this
  kind of claim, about this subject, for this purpose. -/
  accepted : Bool := true
  /-- CORE-IN-13, CORE-S-2: a claim is fresh when admitted and when used. -/
  fresh : Bool := true
  /-- CORE-IN-10, CORE-E-1: the terms of a claim can be kept, and allow the purpose. -/
  keepTerms : Bool := true
  /-- CORE-E-2, CORE-OUT-15: every claim that the action lists is admitted, or covered by RL-8. -/
  support : Bool := true
  /-- CORE-OUT-15: the action lists every claim that it depends on, as the domain profile says. -/
  needed : Bool := true
  /-- CORE-IN-16, CORE-IN-17: only admitted claims are given to the core and memory as claims. -/
  admittedOnly : Bool := true
  /-- CORE-IN-16, UNS-8: an item reaches the core with its terms, which the gate has fixed. -/
  itemLabeled : Bool := true
  /-- UNS-2: unstructured content is labeled. -/
  labeled : Bool := true
  /-- CORE-OUT-5: the terms on each item allow the recipient and the purpose. -/
  itemTerms : Bool := true
  /-- CORE-E-6, CORE-OUT-5: the terms attached are at least as strict. -/
  attach : Bool := true
  /-- UC-3, DER-22: a derived item carries the terms of its inputs. -/
  derive_ : Bool := true
  /-- UNS-8, UNS-9a: the context rule for free text. -/
  context : Bool := true
deriving DecidableEq, Repr

/-- A condition that counts only while its switch is on. -/
def req (on c : Bool) : Bool := !on || c

@[simp] theorem req_true (c : Bool) : req true c = c := by simp [req]

section Checks
variable (env : Env D) (R : Rules)

/-! ## Questions about the agent's state -/

def verified (M : Run D) (n : Party) (s : Statement D) : Bool :=
  M.any fun e => match e.ev with
    | .verify n' _ s' => decide (n' = n) && decide (s' = s)
    | _ => false

/-- The keys that may sign status answers for a mandate: the status key that it names, and the key that
the gate verified its own signature with. -/
def statusKeyOk (M : Run D) (m : Mandate) (k : Key) : Bool :=
  decide (m.statusKey = some k) || M.any fun e => match e.ev with
    | .verify n k' s => decide (n = m.principal) && decide (k' = k) && decide (s = .mandate m)
    | _ => false

/-- A status event that records a withdrawal of the mandate was accepted. -/
def withdrawnIn (M : Run D) (m : Mandate) : Bool :=
  M.any fun e => match e.ev with
    | .status m' _ s => decide (m' = m) && decide (s = .withdraw m)
    | _ => false

/-- This action was proposed with this decision identifier. -/
def proposed (M : Run D) (r : Nat) (a : Action) : Bool :=
  M.any fun e => match e.ev with
    | .propose r' a' => decide (r' = r) && decide (a' = a)
    | _ => false

/-- An unexpired in-force answer whose stated time is no earlier than any proposal with this decision
identifier, and no later than now. It also requires a recorded proposal of this action under this decision
ID. -/
def freshStatus (M : Run D) (m : Mandate) (r : Nat) (a : Action) (now : Time) : Bool :=
  proposed M r a && M.any fun e => match e.ev with
    | .status m' _ (.inForce i made exp) =>
        decide (m' = m) && decide (i = m) && decide (made ≤ now) && decide (now < exp)
          && M.all fun e' => match e'.ev with
              | .propose r' _ => !decide (r' = r) || decide (env.clock e'.time ≤ made)
              | _ => true
    | _ => false

/-- The mandate that an action was taken under. -/
def Basis.under : Basis D → Option Mandate
  | .mandate m => some m
  | .approved m _ => some m
  | _ => none

/-- What was spent under a mandate. -/
def spent (mid : Nat) : Run D → Nat
  | [] => 0
  | e :: h =>
    match e.ev with
    | .act x _ => (if x.basis.under.map Mandate.id = some mid then x.action.amount else 0) + spent mid h
    | _ => spent mid h

/-- The approval was used for an action with this digest. -/
def used (M : Run D) (ap : Approval D) (d : D) : Bool :=
  M.any fun e => match e.ev with
    | .act x _ => match x.basis with
        | .approved _ ap' => decide (ap' = ap) && decide (env.digest x.action = d)
        | _ => false
    | _ => false

/-- When an approval covers an acceptance too, the acceptance went out under it, and nothing has ended
the offer or the agreement. -/
def deliveryOk (M : Run D) (ap : Approval D) (a : Action) : Bool :=
  match a.kind with
  | .deliver o => decide (ap.covers.length ≤ 1)
      || (M.any fun e => match e.ev with
          | .act y _ => match y.basis with
              | .approved _ ap' => decide (ap' = ap) && decide (y.action.kind = .accept o)
                  && ap.covers.contains (env.digest y.action)
              | _ => false
          | _ => false)
        && !M.any fun e => decide (e.ev = .offerEnded o)
  | _ => true

def runUsed (M : Run D) (r : Nat) : Bool :=
  M.any fun e => match e.ev with
    | .act x _ => decide (x.run = r)
    | _ => false

/-- An earlier action gave the grant with this ID to the same recipient, until a time that `ended` accepts. -/
def ownGrant (M : Run D) (g : Nat) (to_ : Party) (ended : Time → Bool) : Bool :=
  M.any fun e => match e.ev with
    | .act x _ => match x.action.kind with
        | .giveAccess g' u => decide (g' = g) && decide (x.action.to_ = to_) && ended u
        | _ => false
    | _ => false

def admittedIn (M : Run D) (c : Claim) (p : Purpose) : Bool :=
  M.any fun e => match e.ev with
    | .admit c' p' => decide (c' = c) && decide (p' = p)
    | _ => false

def admittedAny (M : Run D) (c : Claim) : Bool :=
  M.any fun e => match e.ev with
    | .admit c' _ => decide (c' = c)
    | _ => false

def arrivedIn (M : Run D) (c : Claim) : Bool := M.any fun e => decide (e.ev = .arrive c)

/-- A request with this identifier was made. -/
def askedIn (M : Run D) (i : Nat) : Bool :=
  M.any fun e => match e.ev with
    | .ask _ r _ => decide (r.id = i)
    | _ => false

/-- Every label of the item passes the test. -/
def labels (M : Run D) (i : Nat) (test : Terms → Bool) : Bool :=
  M.all fun e => match e.ev with
    | .label i' t _ => !decide (i' = i) || test t
    | _ => true

/-- The gate has fixed terms on this item. -/
def labeledIn (M : Run D) (i : Nat) : Bool :=
  M.any fun e => match e.ev with
    | .label i' _ _ => decide (i' = i)
    | _ => false

/-- Every item and claim in the core's context could itself be sent, and nothing in it is unaccepted. -/
def contextClear (M : Run D) (to_ : Party) (p : Purpose) : Bool :=
  M.all fun e => match e.ev with
    | .give (.item i) _ => labels M i fun t => t.allows to_ p
    | .give (.claim c) _ => c.terms.allows to_ p
    | .give (.raw ..) _ => false
    | _ => true

/-! ## The checks -/

def named (o : Option Nat) (test : Nat → Bool) : Bool :=
  match o with
  | some v => test v
  | none => !R.named

/-- The grant covers the action, as far as it names it. -/
def covers (g : Grant) (a : Action) : Bool :=
  decide (g.kind = a.kind) && named R g.to_ (fun v => decide (v = a.to_))
    && named R g.object (fun v => decide (v = a.object))
    && named R g.maxAmount (fun v => decide (a.amount ≤ v))
    && named R g.purpose (fun v => decide (v = a.purpose))

/-- The mandate holds for this action, whether or not an approval is needed. -/
def mandateOk (M : Run D) (now : Time) (m : Mandate) (r : Nat) (a : Action) : Bool :=
  req R.mandateVerified
      (verified M env.principal (.mandate m) && decide (m.principal = env.principal)
        && decide (m.agent = env.self))
    && req R.mandateWindow (decide (m.starts ≤ now) && decide (now < m.ends))
    && req R.prohibited (!m.prohibits.contains a.kind)
    && req R.limits (decide (spent m.id M + a.amount ≤ m.budget))
    && req R.withdrawn (!withdrawnIn M m)
    && req R.statusFresh (!a.lasting || freshStatus env M m r a now)
    && req R.recipient (env.recipientOk a.to_ a.purpose)

/-- The approval holds for this action, and the mandate lets this approver decide it. -/
def approvalOk (M : Run D) (now : Time) (m : Mandate) (ap : Approval D) (a : Action) : Bool :=
  req R.approver (verified M ap.approver (.approval ap)
      && m.grants.any fun g => covers R g a && g.approvers.contains ap.approver)
    && req R.exact (ap.covers.contains (env.digest a))
    && req R.approvalExpiry (decide (now < ap.expires))
    && req R.once (!used env M ap (env.digest a))
    && req R.pairOrder (deliveryOk env M ap a)

def freshAt (now : Time) (c : Claim) : Bool :=
  decide (c.madeAt ≤ now) && decide (now ≤ c.madeAt + env.maxAge c.kind)

/-- The action lists a claim for everything that it depends on. -/
def listsNeeded (a : Action) : Bool :=
  (env.needs a).all fun n => a.rests.any fun c => decide (c.kind = n.1) && decide (c.about = n.2)

def supported (M : Run D) (now : Time) (x : Act D) : Bool :=
  x.action.rests.all fun c =>
    (admittedIn M c x.action.purpose && req R.fresh (freshAt env now c))
      || match x.basis with
          | .approved _ ap => ap.relies.contains c && env.mayRely c.kind
          | _ => false

def itemsOk (M : Run D) (a : Action) : Bool :=
  a.items.all fun c =>
    labels M c.item fun t =>
      req R.itemTerms (t.allows a.to_ a.purpose) && req R.attach (c.terms.atLeast t)

def unfinishedIn (M : Run D) (g : Nat) : Bool :=
  M.any fun e => decide (e.ev = .unfinished g)

/-- Access that the agent gave may be ended when its time is up, when the action it was made for did
not complete, or when the principal asks. The action names the grant and carries nothing else. -/
def endAccessOk (M : Run D) (now : Time) (a : Action) : Bool :=
  match a.kind with
  | .endAccess g =>
      (a.bare && decide (a.object = g)) && a.rests.isEmpty && ownGrant M g a.to_ (fun _ => true)
        && (ownGrant M g a.to_ (fun u => decide (u ≤ now)) || unfinishedIn M g
          || verified M env.principal (.endAccess g))
  | _ => false

/-- The outbound gate: may this action go out now? -/
def actOk (h : Run D) (now : Time) (x : Act D) : Bool :=
  let M := mem h
  req R.recordFirst ((ledger h).contains x)
    && req R.oneRun (!runUsed M x.run)
    && match x.basis with
      | .endAccess => req R.endAccess (endAccessOk env M now x.action)
      | .publicRead =>
          req R.stop (!verified M env.principal .stop)
            && req R.bareRead (decide (x.action.kind = .publicRead) && x.action.bare
              && env.plain x.action.object)
            && (req R.support (supported env R M now x) && req R.needed (listsNeeded env x.action))
      | .mandate m =>
          req R.stop (!verified M env.principal .stop)
            && mandateOk env R M now m x.run x.action
            && (m.grants.any fun g => covers R g x.action && g.outright)
            && (req R.support (supported env R M now x) && req R.needed (listsNeeded env x.action))
            && itemsOk R M x.action
            && req R.context (x.action.text.isNone || contextClear M x.action.to_ x.action.purpose)
      | .approved m ap =>
          req R.stop (!verified M env.principal .stop)
            && mandateOk env R M now m x.run x.action
            && approvalOk env R M now m ap x.action
            && (req R.support (supported env R M now x) && req R.needed (listsNeeded env x.action))
            && itemsOk R M x.action

/-- May this event happen next, when `h` happened before? Events outside the gates always may:
nothing limits what other parties, the network, the core or a fault can do. -/
def stepOk (h : Run D) (e : Entry D) : Bool :=
  let M := mem h
  let now := env.clock e.time
  match e.ev with
  | .verify n k _ => req R.keyLookup (env.gives n k now)
  | .status m k _ => req R.statusKey (statusKeyOk M m k)
  | .admit c p =>
      req R.accepted (verified M c.source (.claim c) && env.accepts c.source c.kind c.about p)
        && req R.fresh (freshAt env now c) && req R.keepTerms (env.canKeep c.terms.duties && c.terms.purposes.contains p)
  | .label _ t inputs => req R.derive_ (inputs.all fun j => labels M j t.atLeast)
  | .give c true => match c with
      | .claim c => req R.admittedOnly (admittedAny M c)
      | .raw _ l => req R.labeled l
      | .item i => req R.itemLabeled (labeledIn M i)
  | .ask _ r bound => req R.builtFromAction (decide (bound = r.actions.map env.digest))
      && req R.oneOrPair (oneOrPair r.actions)
      && req R.newRequest (!askedIn M r.id)
      && req R.showArrived (r.unvouched.all (arrivedIn M))
  | .act x true => actOk env R h now x
  | _ => true

/-- The agent follows the rules that are switched on, at every step. -/
def follows : Run D → Bool
  | [] => true
  | e :: h => stepOk env R h e && follows h

end Checks

/-! ## Assumptions

Each is about the world, not about the gate's checks. The numbers are those of
`07-threat-model.md`, section 5.1.

`follows` runs the selected model checks. ASM-2, ASM-3 and ASM-13 motivate trusting those checks in a
deployment. Policy and trust inputs are supplied. The G-1 mandate branch establishes prior principal
signing under its stated hypotheses.
-/

section Assumptions
variable (env : Env D) (run : Run D)

/-- An explicit premise requiring nondecreasing true timestamps in trace order. Ties are allowed. -/
def Ordered : Prop := run.Pairwise fun later earlier => earlier.time ≤ later.time

/-- ASM-1. Every action goes through the outbound gate. -/
def Mediated : Prop := ∀ t x g, (⟨t, .act x g⟩ : Entry D) ∈ run → g = true

/-- ASM-1. Everything the core and memory receive comes through the inbound gate. -/
def MediatedIn : Prop := ∀ t c g, (⟨t, .give c g⟩ : Entry D) ∈ run → g = true

/-- ASM-8. The agent's state never goes back to an earlier one. -/
def StateKept : Prop := ∀ t n, (⟨t, .restore n⟩ : Entry D) ∉ run

/-- ASM-9. The gate's clock shows the true time. -/
def ClockTrue : Prop := ∀ t, env.clock t = t

/-- ASM-12. The record keeps what is written. -/
def RecordKept : Prop := ∀ t, (⟨t, .wipe⟩ : Entry D) ∉ run

/-- ASM-14. A signature that verifies was made, before, with that key over that statement. -/
def Unforgeable : Prop := ∀ h t k s,
  ((∃ n, Occurs run h ⟨t, .verify n k s⟩) ∨ (∃ m, Occurs run h ⟨t, .status m k s⟩)) →
    ∃ t' q, (⟨t', .sign q k s⟩ : Entry D) ∈ h

/-- ASM-14. Two actions never have the same digest. -/
def DigestExact : Prop := ∀ a b, env.digest a = env.digest b → a = b

/-- ASM-15, with ASM-10 and ASM-11 for the keys of the principal and of approvers. A key that the
identity profile gives for a name was used by that party and by nobody else. -/
def KeysAreParties : Prop := ∀ h t n k s, Occurs run h ⟨t, .verify n k s⟩ →
  env.gives n k (env.clock t) = true →
    ∀ t' q s', (⟨t', .sign q k s'⟩ : Entry D) ∈ h → q = n

/-- ASM-10 and ASM-11, the device. Each approval signed by its named approver has a prior ask and a
subsequent display of the same request before signing. The signature binds the digest list carried by the
ask, the request ID, and the request's unvouched list. -/
def DevicesHonest : Prop := ∀ h t p k ap, Occurs run h ⟨t, .sign p k (.approval ap)⟩ →
  ap.approver = p → ∃ g t₁ t₂ r, Occurs h g ⟨t₂, .display p r⟩ ∧
    (⟨t₁, .ask p r ap.covers⟩ : Entry D) ∈ g ∧ r.id = ap.request ∧ ap.relies = r.unvouched

/-- A key that may sign status answers for the mandate, at a gate with this past. -/
def StatusKeyOf (h : Run D) (m : Mandate) (k : Key) : Prop :=
  m.statusKey = some k ∨ ∃ t, (⟨t, .verify m.principal k (.mandate m)⟩ : Entry D) ∈ h

/-- For a matching in-force status event and signature, the status key must qualify in the event's prior
history for this premise to apply, and the stated time is no later than signing. No earlier withdrawal
signature over that mandate may use its designated status key or any key with which the gate verifies the
mandate anywhere in the run. ASM-16 is weaker: the signer reports a withdrawal once they have learned of
it. This premise allows no delay, covers withdrawals that were never delivered, and also limits the stated
time. -/
def StatusHonest : Prop := ∀ h t m k made exp h' t',
  Occurs run h' ⟨t', .status m k (.inForce m made exp)⟩ → StatusKeyOf h' m k →
  ∀ q, Occurs run h ⟨t, .sign q k (.inForce m made exp)⟩ →
    made ≤ t ∧ ∀ t₀ q₀ k₀, StatusKeyOf run m k₀ →
      (⟨t₀, .sign q₀ k₀ (.withdraw m)⟩ : Entry D) ∉ h

end Assumptions

end Answerable
