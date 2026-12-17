import { useEffect, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { MAX_LEVELS } from "../../shared/loyalty/limits";
import { MEASURES } from "../../shared/loyalty/types";
import type { Campaign, Measure } from "../../shared/loyalty/types";
import type { FormResult } from "../campaign-form.server";
import {
  emptyLevel,
  recalculatesProgress,
  REWARD_KINDS,
  thresholdMessage,
  withMeasure,
  withRewardKind,
} from "../utils/campaign-form";
import type {
  CampaignDraft,
  LevelDraft,
  RewardKind,
} from "../utils/campaign-form";
import { currencyDigits, measureLabel } from "../utils/campaign-labels";

const REWARD_LABELS: Record<RewardKind, string> = {
  order_percent: "Percent off the order",
  order_amount: "Amount off the order",
  free_shipping: "Free shipping",
};

const THRESHOLD_LABELS: Record<Measure, string> = {
  spend: "Amount spent, at least",
  orders: "Number of orders, at least",
  items: "Items bought, at least",
  cart_items: "Items in the cart, at least",
};

type Saved = Pick<Campaign, "measure" | "startDate" | "endDate"> | null;
type Errors = Record<string, string>;

function LevelFields({
  index,
  level,
  measure,
  currencyCode,
  errors,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  level: LevelDraft;
  measure: Measure;
  currencyCode: string;
  errors: Errors;
  canRemove: boolean;
  onChange: (level: LevelDraft) => void;
  onRemove: () => void;
}) {
  const key = `levels.${index}`;
  // "Choose a reward" belongs to the kind; any other reward message to the value
  const rewardError = errors[`${key}.reward`];
  return (
    <s-box
      padding="base"
      border="base"
      borderRadius="base"
      background="subdued"
    >
      <s-stack gap="base">
        <s-heading>{`Level ${index + 1}`}</s-heading>
        <s-text-field
          label={THRESHOLD_LABELS[measure]}
          prefix={measure === "spend" ? currencyCode : undefined}
          value={level.threshold}
          error={thresholdMessage(
            errors[`${key}.threshold`],
            measure,
            currencyDigits(currencyCode),
          )}
          onInput={(event) =>
            onChange({ ...level, threshold: event.currentTarget.value })
          }
        />
        <s-select
          label="Reward"
          placeholder="Choose a reward"
          value={level.kind}
          error={level.kind === "" ? rewardError : undefined}
          onChange={(event) => {
            onChange(
              withRewardKind(
                level,
                event.currentTarget.value as RewardKind | "",
              ),
            );
          }}
        >
          {REWARD_KINDS.map((kind) => (
            <s-option key={kind} value={kind}>
              {REWARD_LABELS[kind]}
            </s-option>
          ))}
        </s-select>
        {(level.kind === "order_percent" || level.kind === "order_amount") && (
          <s-text-field
            label={
              level.kind === "order_percent" ? "Percent off" : "Amount off"
            }
            prefix={level.kind === "order_amount" ? currencyCode : undefined}
            suffix={level.kind === "order_percent" ? "%" : undefined}
            value={level.value}
            error={rewardError}
            onInput={(event) =>
              onChange({ ...level, value: event.currentTarget.value })
            }
          />
        )}
        {canRemove && (
          <s-stack direction="inline">
            <s-button
              variant="tertiary"
              tone="critical"
              accessibilityLabel={`Remove level ${index + 1}`}
              onClick={onRemove}
            >
              Remove level
            </s-button>
          </s-stack>
        )}
      </s-stack>
    </s-box>
  );
}

// The fields of one campaign, with a message next to each one that has a problem.
// It holds what is typed; saving hands the draft to `onSave`.
export function CampaignFormView({
  heading,
  initial,
  saved,
  today,
  currencyCode,
  errors: serverErrors,
  saving,
  onSave,
}: {
  heading: string;
  initial: CampaignDraft;
  // What is stored now, to tell whether this save changes the progress; null when new
  saved: Saved;
  today: string;
  currencyCode: string;
  errors: Errors;
  saving: boolean;
  onSave: (draft: CampaignDraft) => void;
}) {
  const [draft, setDraft] = useState(initial);
  // The messages belong to the draft that was sent. Once the merchant changes
  // anything they could point at the wrong field (a removed level moves the others
  // up), so they go until the next save.
  const [edited, setEdited] = useState(false);
  const errors: Errors = edited ? {} : serverErrors;

  const edit = (change: (current: CampaignDraft) => CampaignDraft) => {
    setEdited(true);
    setDraft(change);
  };
  const update = (changes: Partial<CampaignDraft>) =>
    edit((current) => ({ ...current, ...changes }));
  const setLevel = (index: number, level: LevelDraft) =>
    update({
      levels: draft.levels.map((old, i) => (i === index ? level : old)),
    });

  return (
    <s-page heading={heading}>
      <s-link slot="breadcrumb-actions" href="/app">
        Campaigns
      </s-link>
      <s-button
        slot="primary-action"
        variant="primary"
        loading={saving}
        onClick={() => {
          setEdited(false);
          onSave(draft);
        }}
      >
        Save
      </s-button>

      {errors.form && (
        <s-banner tone="critical" heading="Could not save the campaign">
          {errors.form}
        </s-banner>
      )}
      {recalculatesProgress(saved, draft, today) && (
        <s-banner tone="warning" heading="This recalculates progress">
          This campaign has already started. Changing its dates or what it
          measures recalculates the progress of every customer when you save.
        </s-banner>
      )}

      <s-section heading="Details">
        <s-stack gap="base">
          <s-text-field
            label="Name"
            value={draft.name}
            error={errors.name}
            onInput={(event) => update({ name: event.currentTarget.value })}
          />
          <s-grid gridTemplateColumns="1fr 1fr" gap="base">
            <s-date-field
              label="Start date"
              value={draft.startDate}
              error={errors.startDate}
              onChange={(event) =>
                update({ startDate: event.currentTarget.value })
              }
            />
            <s-date-field
              label="End date"
              details="The end day is included."
              value={draft.endDate}
              error={errors.endDate}
              onChange={(event) =>
                update({ endDate: event.currentTarget.value })
              }
            />
          </s-grid>
        </s-stack>
      </s-section>

      <s-section heading="Goal and combining">
        <s-stack gap="base">
          <s-select
            label="What customers are measured on"
            value={draft.measure}
            error={errors.measure}
            onChange={(event) =>
              edit((current) =>
                withMeasure(current, event.currentTarget.value as Measure),
              )
            }
          >
            {MEASURES.map((measure) => (
              <s-option key={measure} value={measure}>
                {measureLabel(measure)}
              </s-option>
            ))}
          </s-select>
          <s-switch
            label="Combine with other campaigns' rewards"
            details="When off, this reward applies only if it is worth more than everything else together."
            checked={draft.stackRewards}
            error={errors.stackRewards}
            onChange={(event) =>
              update({ stackRewards: event.currentTarget.checked })
            }
          />
          {draft.measure !== "cart_items" && (
            <s-switch
              label="Count these orders toward other campaigns too"
              details="When off, an order counts only toward this campaign, not toward others running on the same days."
              checked={draft.shareProgress}
              error={errors.shareProgress}
              onChange={(event) =>
                update({ shareProgress: event.currentTarget.checked })
              }
            />
          )}
        </s-stack>
      </s-section>

      <s-section heading="Levels">
        <s-stack gap="base">
          <s-paragraph>
            A customer gets the reward of the highest level they reach. It
            replaces the lower ones.
          </s-paragraph>
          {errors.levels && (
            <s-banner tone="critical">{errors.levels}</s-banner>
          )}
          {draft.levels.map((level, index) => (
            <LevelFields
              // The position is the level's identity: levels have no other id
              key={index}
              index={index}
              level={level}
              measure={draft.measure}
              currencyCode={currencyCode}
              errors={errors}
              canRemove={draft.levels.length > 1}
              onChange={(next) => setLevel(index, next)}
              onRemove={() =>
                update({ levels: draft.levels.filter((_, i) => i !== index) })
              }
            />
          ))}
          <s-stack direction="inline">
            <s-button
              disabled={draft.levels.length >= MAX_LEVELS}
              onClick={() =>
                update({ levels: [...draft.levels, emptyLevel()] })
              }
            >
              Add a level
            </s-button>
          </s-stack>
        </s-stack>
      </s-section>
    </s-page>
  );
}

// Creates or edits one campaign. The server reads the draft, checks it and answers
// with a message per field.
export function CampaignForm(props: {
  heading: string;
  initial: CampaignDraft;
  saved: Saved;
  today: string;
  currencyCode: string;
}) {
  const fetcher = useFetcher<FormResult>();
  const shopify = useAppBridge();
  const navigate = useNavigate();

  const result = fetcher.data;

  useEffect(() => {
    if (result?.ok) {
      shopify.toast.show("Campaign saved");
      void navigate("/app");
    }
  }, [result, shopify, navigate]);

  return (
    <CampaignFormView
      {...props}
      errors={result && !result.ok ? result.errors : {}}
      // Saved but not yet left: a second click would create the campaign twice
      saving={fetcher.state !== "idle" || result?.ok === true}
      onSave={(draft) =>
        fetcher.submit({ draft: JSON.stringify(draft) }, { method: "post" })
      }
    />
  );
}
