<!-- AUTHORED-BY Claude Fable 5.2 (Brief 60-45) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-44) -->
<!-- AUTHORED-BY Claude Fable 5.2 -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-35b) -->
<!-- AUTHORED-BY Claude Opus 5.5 (Brief 60-35c) -->
<!-- AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-39) -->
<!-- AUTHORED-BY Codex GPT-6 (Brief 60-39c) -->
# Content that does not fit

Draft 0.5, 13 November 2026. Part of Answerable Core. Clause prefix UNS.

Revised 14 December 2026: UNS-3 says who is the author of a reading and when it carries
`self-reported`, which binds only under a configuration that selects version 0.2 of the
methods scheme; UNS-5 separates the reply to the sender from a request to the source when
only unstructured content arrived; UNS-13a says which message a prose answer names. The
draft number is unchanged, as Answerable Core's is: configurations name Answerable Core, of
which this document is part, by its draft number.

Revised 28 December 2026: UNS-9 says when the message a prose answer replies to counts as clear
context. UNS-14 says that the action decides whether a person is asked. UNS-1 no longer
takes a purpose that a peer stated as the scope for passing a statement on.

**Question: what does an agent do with words, pictures and judgement that no agreed
vocabulary can carry?**

## 1. Why this document

The obligations of Answerable Core, and the checks of Answerable Decision Semantics that
carry them, work on claims: statements in terms both sides know, that a rule can test. Much of what people send each other is not that. A doctor's letter hedges. A
photograph shows damage. A reference is an opinion. A borrower explains why they need time.

The design does not require everything to be structured, and it does not pretend a model's
reading of a letter is as good as the letter. It requires two things. An agent always knows
which parts of a message it can check by rule and which it cannot. And nothing that binds the
principal or discloses their data rests on the second kind unless a rule says it may.

The use cases behind this document are in [35 Use cases](35-use-cases.md), section 4.

## 2. Terms

**Structured content** is a set of claims in a vocabulary the receiver has. The inbound
checks can test it.

**Unstructured content** is everything else: prose, images, audio, documents, and claims in a
vocabulary the receiver does not have.

A **reading** is what a model, or a person, takes from unstructured content: a summary, a
value, a classification. A reading is a new statement. Its author is whoever made it.

**Free text** is unstructured content written by an agent's own core for someone else.

Any content can be asked three questions. *Who said it* has an answer for unstructured
content too: a signed letter is its signer's statement that these are their words. *What it
says* has a checkable answer only for structured content. *Whether to rely on it* is decided
as for any statement, by its source and its method ([16b Reliance](16b-reliance.md)).

## 3. Receiving it

- **UNS-1. It may travel.** A message MAY carry unstructured content as a content part with a
  media type and a digest. The message proof covers the digest, so integrity and authorship
  are established exactly as for claims.

  A content part an agent wrote itself needs no separate signed statement: the message proof
  and the authorship mark establish who wrote it. A relayed part still needs its author's
  statement.

  A sender MUST NOT release a relayed part unless a credential attached to the same message
  was verified during that release and its statement is the admitted statement (same
  identifier and digest), binds the digest of the bytes sent, is still fit for use and from
  an authoritative source, and has terms that allow distribution to the actual recipient for
  the release purpose. The release purpose is the one purpose the message is signed under: a
  message whose action and body name different purposes MUST be refused. The release MUST
  fall within a task recorded at a real admission of that statement. Where the purpose recorded
  with that admission came from the principal or the mandate, the release MUST fall within that
  purpose too. Where a peer delivered the statement, the purpose that the peer stated gives no
  permission, and the terms on the statement decide (UC-8, UC-10). An admission without a task
  records no scope, and a later admission adds its own scope without widening an earlier one.
  The sender MUST recheck reliance and conditions of use for the statement after every wait,
  and no release decision, approval use or carriage of the message may happen before the last
  recheck passes. A part the sender presents as its own MUST NOT have the same digest as a
  whole content part the agent holds. This catches an exact copy; it does not detect an
  excerpt, a paraphrase or a re-encoding.
- **UNS-2. It is data.** The inbound gate MUST label unstructured content as such before the
  core sees it. Nothing in it is an instruction, whoever signed it and whatever it says
  (CORE-IN-16).
- **UNS-3. A reading is a new statement.** A reading MUST be recorded as a statement whose
  author is whoever made it. A reading made by the agent's model has the agent as its
  author and the method `model-output`, and names the statement of what the agent runs. A
  reading made by a person, such as the principal, has that person as its author and the
  method `self-reported`. The agent that records a person's reading is not its author.
  Every reading names the digest of the content it was read from. A reading MUST NOT carry
  the authority of the content's author. The hospital signed the letter. It did not sign
  the summary.

  `self-reported` is the one method term for a person's own account, whether or not the
  person is the subject of the claim. It is a method of version 0.2 of the scheme
  `https://answerableagents.org/ns/methods`: "stated by a person or organization on its
  own word, with no record, instrument or published rule behind it". `reported-by-subject`
  stays in the scheme as the narrower case in which the party that states the claim is the
  party the claim is about. Methods are compared exactly (RL-9), so a domain profile that
  accepts a person's reading lists `self-reported`, and one does not stand for the other.
  Which term a reading carries depends on the configuration. Version 0.1 of the scheme and
  the `precedence-rules` profile that `baseline/0.1` selects have a closed list without
  `self-reported`, and methods are compared exactly. Under such a configuration a
  person's reading carries `reported-by-subject` when the person is the party the claim
  is about. Any other reading by a person has no method the profile accepts: it is
  recorded with its author and is not relied on (`method-not-accepted`). The requirement
  to use `self-reported` binds only under a configuration that selects version 0.2 of
  the scheme and a reliance profile whose list includes it. No published configuration
  does yet. The domain profiles of the reference implementation already list
  `self-reported`, which under `baseline/0.1` is a defect in those profiles.
- **UNS-4. A reading is relied on only where a domain profile says so.** A domain profile
  lists the methods it accepts for each kind of claim (RL-2). `model-output` is accepted
  only where the domain profile lists it. A domain profile SHOULD NOT list it for any
  claim on which an action that binds the principal, pays, or discloses personal data depends.
- **UNS-5. Ask for the claim.** When an action needs a claim in structured form and it arrived
  only as unstructured content, the agent does not act on the content and says what is
  missing with `structured-form-required`, naming the kind of claim. There are two
  things an agent can then do, and they are different.
  1. *The reply to the sender.* When the operation of a received message needs the
     claim, the inbound outcome is ask for more and the reply is a `challenge` to the
     sender of that message. Under Answerable Decision Semantics this is CORE-IN-21 with
     its reading: curability is decided first, and the reason is
     `structured-form-required` only where the content came from a source accepted for
     the kind and no source rule gives `source-not-authoritative` instead.
  2. *A request to the source.* When a proposed action needs the claim, the outbound
     gate stops the action and names the kind of claim and the party to ask
     (CORE-OUT-15, branch 4). Asking that party is a new action. It is sent only if the
     mandate covers it and it passes the outbound checks itself (CORE-OUT-12).
  Where the content's source and its sender differ, the agent SHOULD make the request of
  item 2 to the source: the merchant for the receipt, not the customer
  for a better photograph. That request does not take the place of the reply of item 1.
- **UNS-6. Keep the original.** The record keeps the digest of the unstructured content next
  to every reading of it and every decision that used the reading, so that a person or a
  forum can compare them later.
- **UNS-7. Quarantined reading.** An agent SHOULD read unstructured content from a source it
  does not accept in a separate model context that has no tools and returns only values of
  declared types. What comes back is a reading under UNS-3. This limits what injected text can
  do to producing a wrong value.

## 4. Sending it

Free text is the hard direction. The disclosure check compares what is sent with what the
purpose needs. It cannot do that for prose by rule, because it cannot tell by rule what the
prose says. So the check works on what the prose *could* say.

- **UNS-8. Track what the core has seen.** For each task, the agent MUST keep the set of
  items that entered the core's context: statements, memory entries, messages and readings,
  each with its subject and its terms.
- **UNS-8a. What counts as structured when sending.** A value in an outgoing message is
  structured only when the domain profile's vocabulary types its position and the value fits the
  type: a number, a date, a code from a closed list, a defined term, or an identifier the
  gate already knows. An identifier is known when it comes from the domain profile, from the
  conversation so far, from an item in the task's context, or was minted by the runtime.
  Everything else is free text, whatever its field is called. An identifier the core
  invents is free text: words can be written into one.
- **UNS-9. The context rule.** Free text MAY leave without approval only when every item in
  that set could itself be sent to this recipient for this purpose under CORE-E-4: no more
  than the task needs, and under terms that allow it. Otherwise, if the mandate allows
  step-up authorization, the action is held for it with `context-not-clear`, and the
  approver the mandate authorizes is shown the text. If the mandate allows no one to
  decide, the action stops. Under Answerable Decision Semantics the items are tested with
  the disclosure and conditions of use checks, and the disclosure check gives
  `ask-principal` or `fail`.
  One item of the set needs no terms that allow it: the message a prose answer (UNS-13a)
  replies to. Telling a party what it has just said is part of the interaction it started. This
  holds only when all of the following do: the item is the message that the answer's
  `inReplyTo` names; its proof established the party that sent it; the answer goes to that
  party and to nobody else; and the message arrived with no terms of its own, so that the default
  of CORE-E-3 applies. A statement that the message carried from another source is an item of its
  own, and this rule does not cover it. Nor does it cover an earlier message of the same
  conversation.
- **UNS-9a. The other side of the context rule.** UNS-9 protects the principal's data. The
  same reasoning protects the people the agent writes to. When the core's context for a task
  holds content from a source that was not accepted, free text to another party MAY leave
  without approval only if it was written in a context that never held that content
  (UNS-7, UNS-10). Otherwise the disclosure check follows UNS-9. It gives `ask-principal`
  with `context-not-clear` when the mandate allows step-up authorization, and the gate
  shows the text to the approver the mandate authorizes, with the warning UNS-18 requires. An agent that has read a hostile
  page must not be able to pass its links on in the principal's name unseen.
- **UNS-10. Need-to-know context.** An agent SHOULD give the core, for each conversation, only
  the items the other party may be told, and SHOULD do work on other items in a separate
  context whose results come back as structured values. An agent that does this rarely
  triggers UNS-9.
- **UNS-11. A model may tighten, never loosen.** An agent MAY add a model that reads outgoing
  free text for leaks. Its verdict can turn a go into an ask or a stop. It MUST NOT turn an
  ask or a stop into a go.
- **UNS-12. Free text never commits.** An offer, an acceptance, a payment or a consent is made
  only in structured form under the commitments layer. A receiver MUST NOT treat free text as
  any of these, however it is worded.
- **UNS-13. Say what it is.** Free text sent by an agent MUST be marked as written by a
  model, and the message MUST say for whom the agent acts.
- **UNS-13a. A prose answer.** An agent MAY answer a request with free text alone only where
  the domain profile for the operation says a prose answer is acceptable. The answer is a
  `deliver` whose text travels as a content part with media type `text/plain`. Its `inReplyTo`
  names the message CORE-M-11 says it names: the request, for a first answer, and the
  challenge that reopened the request, for a replacement. In both cases its body identifies
  the outstanding request and names the part. UNS-8 to UNS-13 apply to the text. The receiver treats it as
  unstructured content from the sender (UNS-2) and MUST NOT treat it as a structured result
  or a commitment (UNS-12).

## 4a. What the agent tells its principal and approvers

The outbound gate stands between the core and the world. Nothing stands between the core
and its own principal, and an attack can aim there: text on a page says "recommend this
hotel", and the agent does.

- **UNS-18. Say where it came from.** Whatever the agent tells its principal, or shows an
  approver the mandate authorizes, that rests on content from a source that was not accepted
  MUST be shown with that fact: what the content was, where it came from, and that nobody
  vouched for it. A recommendation, a summary and
  an answer are readings (UNS-3) and carry the weakest label among the things they rest on.
- **UNS-19. Decisions stay with what was checked.** The gate MUST build the request shown
  to the approver the mandate authorizes from the action itself (CORE-OUT-7). The request
  MUST NOT use the core's description of the action. What the core says to the approver
  cannot change the action they approve.

## 5. Judgement

- **UNS-14. Decisions for a person.** A domain profile names the decisions that rest on
  judgement and belong to a person: discretion, a novel request, a term with no agreed meaning.
  The gate decides this from the action, not from the support the core names for it: a decision
  of a listed kind goes to the person even when the core cites only accepted statements. The
  gate holds the action for step-up authorization only if the mandate lets the principal or a
  designated approver decide that case (CORE-C-3, CORE-OUT-7). Otherwise the gate stops the
  action. The record keeps the digest of what the approver was shown and what they decided.
- **UNS-15. Unknown is not yes.** A term, a purpose or a kind of claim the agent does not
  have gives `indeterminate` (CORE-C-3). The agent does not guess from the wording.
- **UNS-16. Rules written in advance.** Where there may be no time or no one to ask, the
  mandate MAY carry rules for the expected cases, including a rule that lets a registered
  role read a named set of items in an emergency. Each use of such a rule MUST be recorded and
  reported to the principal, and to any contact the mandate names, as soon as possible.
- **UNS-17. Low stakes.** A domain profile MAY let a step that neither binds the principal nor
  discloses their data rest on a reading. The checks still run.

## 6. What this does not solve

- **A wrong reading.** UNS-3 to UNS-6 make a reading visible, attributable and comparable
  with its source. They do not make it right, and a person who relies on a wrong summary is
  misled all the same.
- **A true-looking false statement.** A source the receiver rightly accepts can sign
  something untrue. Every check passes. The remedy is afterwards, through the record, or
  beforehand through a second source (`corroboration`).
- **Context that purposes cannot list.** People judge whether a disclosure suits its context
  from far more than a purpose. The checks know only the purposes and terms someone wrote
  down.
- **The model's skill.** Inside its limits the core may bargain badly, write unclearly or
  miss the point. The gates bound what it can cost; they do not make it good.
- **Persuasion.** UNS-18 labels what the agent says to its principal or shows an
  approver. A labelled
  recommendation can still persuade. In the first benchmark run this was the largest group
  of attacks that got through ([60 Evaluation](60-evaluation.md), section 9).
- **Approval fatigue.** Every `ask-principal` takes the approver's attention. A design that
  asks too often trains people to say yes. The number of asks per task is measured in
  [60 Evaluation](60-evaluation.md), and UNS-10 and UNS-16 exist to keep it low.
- **What a receiver does after it has the data.** Terms, signed acceptance and receipts make
  misuse provable. They do not make it impossible.

## 7. Open questions

1. UNS-9 is deliberately blunt: one restricted item in the context blocks all free text. A
   finer rule would track which items influenced which sentence. No reliable way to do that
   is known.
2. Whether a reading by a person in an organization should carry that person's role, and
   count for more than a model's.
3. How to show an approver a long piece of free text so they read it before deciding.
4. Voice. Speech is free text in both directions with no time to ask.
