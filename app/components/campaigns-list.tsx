import type { CampaignRow, CampaignStatus } from "../utils/campaign-labels";

export interface BrokenCampaignRow {
  id: string;
  name: string;
}

const STATUS_BADGES: Record<
  CampaignStatus,
  { tone: "info" | "success" | "neutral"; label: string }
> = {
  scheduled: { tone: "info", label: "Scheduled" },
  running: { tone: "success", label: "Running" },
  ended: { tone: "neutral", label: "Ended" },
};

// Opens the confirm dialog of the same campaign (see ArchiveDialog). The button's
// name says which campaign, because a screen reader hears every row's button.
function ArchiveButton({ id, name }: { id: string; name: string }) {
  return (
    <s-button
      variant="tertiary"
      tone="critical"
      commandFor={`archive-${id}`}
      accessibilityLabel={`Archive ${name}`}
    >
      Archive
    </s-button>
  );
}

function EditButton({ id, name }: { id: string; name: string }) {
  return (
    <s-button
      variant="tertiary"
      href={`/app/campaigns/${id}`}
      accessibilityLabel={`Edit ${name}`}
    >
      Edit
    </s-button>
  );
}

function ArchiveDialog({
  id,
  name,
  busy,
  onArchive,
}: {
  id: string;
  name: string;
  busy: boolean;
  onArchive: (id: string) => void;
}) {
  return (
    <s-modal id={`archive-${id}`} heading={`Archive ${name}?`}>
      <s-paragraph>
        The campaign disappears from your list and stops giving rewards. You
        cannot undo this in the app.
      </s-paragraph>
      <s-button
        slot="primary-action"
        variant="primary"
        tone="critical"
        commandFor={`archive-${id}`}
        command="--hide"
        disabled={busy}
        onClick={() => onArchive(id)}
      >
        Archive
      </s-button>
      <s-button
        slot="secondary-actions"
        commandFor={`archive-${id}`}
        command="--hide"
      >
        Cancel
      </s-button>
    </s-modal>
  );
}

// The campaigns as a table (or an explanation when there are none), a notice when a
// campaign cannot be read, and a confirm dialog per campaign.
export function CampaignsList({
  rows,
  broken,
  busy,
  onArchive,
}: {
  rows: CampaignRow[];
  broken: BrokenCampaignRow[];
  // An archive is running; the dialogs wait for it rather than drop a second one
  busy: boolean;
  onArchive: (id: string) => void;
}) {
  return (
    <>
      <s-button
        slot="primary-action"
        variant="primary"
        href="/app/campaigns/new"
      >
        Create campaign
      </s-button>
      {broken.length > 0 && (
        <s-banner tone="critical" heading="Some campaigns need repair">
          The app cannot read the saved data of the campaigns marked Needs
          repair, so they are not used. Archive them to remove them.
        </s-banner>
      )}

      {rows.length > 0 || broken.length > 0 ? (
        <s-section padding="none">
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Campaign</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header listSlot="labeled">Goal</s-table-header>
              <s-table-header listSlot="labeled">Dates</s-table-header>
              <s-table-header listSlot="labeled">Rewards</s-table-header>
              <s-table-header>Actions</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {rows.map((row) => (
                <s-table-row key={row.id}>
                  <s-table-cell>{row.name}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={STATUS_BADGES[row.status].tone}>
                      {STATUS_BADGES[row.status].label}
                    </s-badge>
                  </s-table-cell>
                  <s-table-cell>{row.measure}</s-table-cell>
                  <s-table-cell>{row.window}</s-table-cell>
                  <s-table-cell>{row.levels}</s-table-cell>
                  <s-table-cell>
                    <EditButton id={row.id} name={row.name} />
                    <ArchiveButton id={row.id} name={row.name} />
                  </s-table-cell>
                </s-table-row>
              ))}
              {broken.map((campaign) => (
                <s-table-row key={campaign.id}>
                  <s-table-cell>{campaign.name}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone="critical">Needs repair</s-badge>
                  </s-table-cell>
                  <s-table-cell>—</s-table-cell>
                  <s-table-cell>—</s-table-cell>
                  <s-table-cell>—</s-table-cell>
                  <s-table-cell>
                    <ArchiveButton id={campaign.id} name={campaign.name} />
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        </s-section>
      ) : (
        <s-section heading="No campaigns yet">
          <s-paragraph>
            A campaign rewards customers who reach a goal, such as spending a
            set amount in a month. Campaigns you create will be listed here.
          </s-paragraph>
          <s-button href="/app/campaigns/new">Create campaign</s-button>
        </s-section>
      )}

      {[...rows, ...broken].map((campaign) => (
        <ArchiveDialog
          key={campaign.id}
          id={campaign.id}
          name={campaign.name}
          busy={busy}
          onArchive={onArchive}
        />
      ))}
    </>
  );
}
