import { StatusPage } from "@/components/status/status-page";

export default function ForbiddenPage() {
    return (
        <StatusPage
            title="Your role does not allow this"
            body="Nothing was changed. If you need this for a case, ask your supervisor or an administrator for access."
        />
    );
}
