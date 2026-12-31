// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import { ShareError, type SharingAdapter } from "../../../shell/share/types";
import { VerifiedWacSharingAdapter } from "../../../shell/share/verified-wac-adapter";

/** Workbook policies cover the container and its inheriting members. */
export class WorkbookSharingAdapter extends VerifiedWacSharingAdapter {
  constructor(
    session: ConstructorParameters<typeof VerifiedWacSharingAdapter>[0],
    /** Drive can supply its verified, read-only load and audience-specific writes. */
    private readonly access?: SharingAdapter,
  ) {
    super(session);
  }
  override async load(container: string, signal: AbortSignal) {
    if (!container.endsWith("/")) throw new ShareError("unsupported");
    return this.access ? this.access.load(container, signal) : super.load(container, signal);
  }
  override setPerson(...args: Parameters<SharingAdapter["setPerson"]>) {
    return this.access ? this.access.setPerson(...args) : super.setPerson(...args);
  }
  override setGeneral(...args: Parameters<SharingAdapter["setGeneral"]>) {
    return this.access ? this.access.setGeneral(...args) : super.setGeneral(...args);
  }
  async setGroup(...args: Parameters<NonNullable<SharingAdapter["setGroup"]>>) {
    if (!this.access?.setGroup) throw new ShareError("unsupported");
    await this.access.setGroup(...args);
  }
}
