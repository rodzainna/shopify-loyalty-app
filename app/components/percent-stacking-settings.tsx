import { useState } from "react";
import {
  PERCENT_STACKINGS,
  type ShopSettings,
} from "../../shared/loyalty/types";

type Mode = ShopSettings["percentStacking"];

const CHOICES: Record<Mode, { label: string; details: string }> = {
  add_up: {
    label: "Add up",
    details: "10% off and 5% off together give 15% off.",
  },
  multiply: {
    label: "Multiply",
    details: "10% off and 5% off together give 14.5% off.",
  },
};

// How percentages from several campaigns combine. Holds only what the merchant has
// picked and not yet saved; Save stays off until that differs from what is saved.
export function PercentStackingSettings({
  saved,
  saving,
  error,
  onSave,
}: {
  saved: Mode;
  saving: boolean;
  error?: string;
  onSave: (mode: string) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const selected = pending ?? saved;

  return (
    <s-section heading="Percentages from more than one campaign">
      <s-stack gap="base">
        <s-choice-list
          label="When a customer earns percentages from several campaigns"
          name="percentStacking"
          error={error}
          onChange={(event) => {
            const [value] = event.currentTarget.values;
            if (value) setPending(value);
          }}
        >
          {PERCENT_STACKINGS.map((mode) => (
            <s-choice key={mode} value={mode} selected={selected === mode}>
              {CHOICES[mode].label}
              <s-text slot="details">{CHOICES[mode].details}</s-text>
            </s-choice>
          ))}
        </s-choice-list>
        <s-stack direction="inline">
          <s-button
            variant="primary"
            disabled={selected === saved}
            loading={saving}
            onClick={() => onSave(selected)}
          >
            Save
          </s-button>
        </s-stack>
      </s-stack>
    </s-section>
  );
}
