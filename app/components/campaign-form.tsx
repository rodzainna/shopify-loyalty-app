import { useEffect, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { MAX_LEVELS } from "../../shared/loyalty/limits";
import { MEASURES } from "../../shared/loyalty/types";
import type { Campaign, Measure } from "../../shared/loyalty/types";
import type { FormResult } from "../campaign-form.server";
import {
  emptyLevel,
  isAmountKind,
  isPercentKind,
  deletedProductErrors,
  isProductKind,
  recalculatesProgress,
  REWARD_KINDS,
  thresholdMessage,
  withMeasure,
  withoutProduct,
  withPickedProducts,
  withRewardKind,
} from "../utils/campaign-form";
import type {
  CampaignDraft,
  LevelDraft,
  ProductDraft,
  RewardKind,
} from "../utils/campaign-form";
import { currencyDigits, measureLabel } from "../utils/campaign-labels";
import { pickProducts } from "../utils/product-picker";

const REWARD_LABELS: Record<RewardKind, string> = {
  order_percent: "Percent off the order",
  order_amount: "Amount off the order",
  product_percent: "Percent off chosen products",
  product_amount: "Amount off chosen products",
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
  onPickProducts,
  onPicked,
}: {
  index: number;
  level: LevelDraft;
  measure: Measure;
  currencyCode: string;
  errors: Errors;
  canRemove: boolean;
  onChange: (level: LevelDraft) => void;
  onRemove: () => void;
  onPickProducts: (current: ProductDraft[]) => Promise<ProductDraft[] | null>;
  // The picker answers later; the form applies it to the draft as it is by then
  onPicked: (picked: ProductDraft[]) => void;
}) {
  const key = `levels.${index}`;
  // "Choose a reward" belongs to the kind, the other reward messages to the percent
  // or amount, and a message about the chosen products to the product list
  const rewardError = errors[`${key}.reward`];
  const productsError = errors[`${key}.products`];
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
        {(isPercentKind(level.kind) || isAmountKind(level.kind)) && (
          <s-text-field
            label={isPercentKind(level.kind) ? "Percent off" : "Amount off"}
            details={
              level.kind === "product_amount"
                ? "Taken off each unit of the chosen products."
                : undefined
            }
            prefix={isAmountKind(level.kind) ? currencyCode : undefined}
            suffix={isPercentKind(level.kind) ? "%" : undefined}
            value={level.value}
            error={rewardError}
            onInput={(event) =>
              onChange({ ...level, value: event.currentTarget.value })
            }
          />
        )}
        {isProductKind(level.kind) && (
          <s-stack gap="small-200">
            <s-text>Products</s-text>
            {level.products.map((product) => (
              <s-stack
                key={product.id}
                direction="inline"
                alignItems="center"
                justifyContent="space-between"
              >
                {product.deleted ? (
                  <s-text tone="critical">
                    {`${product.title}: it is no longer in your store`}
                  </s-text>
                ) : (
                  <s-text>{product.title}</s-text>
                )}
                <s-button
                  variant="tertiary"
                  tone="critical"
                  accessibilityLabel={`Remove ${product.title}`}
                  onClick={() => onChange(withoutProduct(level, product.id))}
                >
                  Remove
                </s-button>
              </s-stack>
            ))}
            {productsError && <s-text tone="critical">{productsError}</s-text>}
            <s-stack direction="inline">
              <s-button
                onClick={async () => {
                  const picked = await onPickProducts(level.products);
                  if (picked) onPicked(picked);
                }}
              >
                {level.products.length > 0
                  ? "Change products"
                  : "Choose products"}
              </s-button>
            </s-stack>
          </s-stack>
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
  onPickProducts,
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
  onPickProducts: (current: ProductDraft[]) => Promise<ProductDraft[] | null>;
}) {
  const [draft, setDraft] = useState(initial);
  // The messages belong to the draft that was sent. Once the merchant changes
  // anything they could point at the wrong field (a removed level moves the others
  // up), so they go until the next save.
  const [edited, setEdited] = useState(false);
  // Problems found here, before anything is sent
  const [blocked, setBlocked] = useState<Errors>({});
  const errors: Errors = edited ? {} : { ...serverErrors, ...blocked };

  const edit = (change: (current: CampaignDraft) => CampaignDraft) => {
    setEdited(true);
    setDraft(change);
  };
  const update = (changes: Partial<CampaignDraft>) =>
    edit((current) => ({ ...current, ...changes }));
  const changeLevel = (
    index: number,
    change: (level: LevelDraft) => LevelDraft,
  ) =>
    edit((current) => ({
      ...current,
      levels: current.levels.map((old, i) => (i === index ? change(old) : old)),
    }));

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
          const found = deletedProductErrors(draft);
          setBlocked(found);
          if (Object.keys(found).length === 0) onSave(draft);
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
              onChange={(next) => changeLevel(index, () => next)}
              onRemove={() =>
                update({ levels: draft.levels.filter((_, i) => i !== index) })
              }
              onPickProducts={onPickProducts}
              onPicked={(picked) =>
                changeLevel(index, (old) => withPickedProducts(old, picked))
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
      onPickProducts={async (current) => {
        try {
          return await pickProducts(shopify, current);
        } catch {
          shopify.toast.show("Could not open the product picker", {
            isError: true,
          });
          return null;
        }
      }}
    />
  );
}
