import { Suspense } from "react";
import { SecondFactorPage } from "@/features/auth/components/second-factor-page";

export default function TwoStepPage() {
    return (
        <Suspense>
            <SecondFactorPage />
        </Suspense>
    );
}
