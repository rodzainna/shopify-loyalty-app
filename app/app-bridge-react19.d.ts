// Until @shopify/app-bridge-react declares it for React 19 (Shopify/shopify-app-bridge#593)
import type { ReactNode } from "react";

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "s-app-nav": { children?: ReactNode };
    }
  }
}
