-- Generated from docs/specs/agent/formal/lean/results.ttl by tools/answerable-spec. Do not edit.
import Answerable.Commitments
import Answerable.Configurations
import Answerable.G1
import Answerable.G1Needs
import Answerable.G2
import Answerable.G2Needs
import Answerable.G3
import Answerable.G3Needs
import Answerable.G4
import Answerable.G4Needs
import Answerable.G5
import Answerable.G5Needs
import Answerable.G6
import Answerable.G7
import Answerable.G7Needs
import Answerable.Identity
import Answerable.ResultCheck

is_theorem Answerable.Commitments.choice_not_vacuous
is_theorem Answerable.Commitments.offeror_can_choose
is_theorem Answerable.Commitments.receipt_not_vacuous
is_theorem Answerable.Commitments.receipt_settles
is_theorem Answerable.Configurations.baseline
is_theorem Answerable.Configurations.baseline_withdrawal_refuted
is_theorem Answerable.Configurations.entryEmail
is_theorem Answerable.Configurations.entryEmail_mailbox_passed_on
is_theorem Answerable.Configurations.entryEmail_withdrawal_refuted
is_theorem Answerable.Configurations.publicRead
is_theorem Answerable.Configurations.publicRead_answers
is_theorem Answerable.Configurations.publicRead_not_vacuous
is_theorem Answerable.G1Needs.not_vacuous
is_theorem Answerable.G2Needs.not_vacuous
is_theorem Answerable.G3Needs.content_not_vacuous
is_theorem Answerable.G3Needs.support_not_vacuous
is_theorem Answerable.G4Needs.not_vacuous
is_theorem Answerable.G5Needs.not_vacuous
is_theorem Answerable.G6Needs.not_vacuous
is_theorem Answerable.G7Needs.stop_not_vacuous
is_theorem Answerable.G7Needs.withdrawal_not_vacuous
is_theorem Answerable.TH4.pinned_name_not_taken_over
is_theorem Answerable.TH4.resolved_name_taken_over
is_theorem Answerable.chain_not_vacuous
is_theorem Answerable.g1_authorized_actions_only
is_theorem Answerable.g2_items
is_theorem Answerable.g2_text
is_theorem Answerable.g3_content
is_theorem Answerable.g3_support
is_theorem Answerable.g4_exact_approval
is_theorem Answerable.g5_change_detected
is_theorem Answerable.g5_recorded_first
is_theorem Answerable.g6_author
is_theorem Answerable.g7_stop
is_theorem Answerable.g7_withdrawal
theorem_assumes Answerable.Commitments.receipt_settles []
theorem_assumes Answerable.TH4.pinned_name_not_taken_over []
theorem_assumes Answerable.g1_authorized_actions_only [1, 2, 3, 8, 9, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g2_items [1, 2, 3, 8, 13]
theorem_assumes Answerable.g2_text [1, 2, 3, 8, 13]
theorem_assumes Answerable.g3_content [1, 2, 3, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g3_support [1, 2, 3, 8, 9, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g4_exact_approval [2, 3, 8, 9, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g5_change_detected [14]
theorem_assumes Answerable.g5_recorded_first [1, 2, 3, 12, 13]
theorem_assumes Answerable.g6_author [2, 3, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g7_stop [1, 2, 3, 8, 9, 10, 11, 13, 14, 15]
theorem_assumes Answerable.g7_withdrawal [1, 2, 3, 9, 13, 14]
