import { StatusPage } from "@/components/status/status-page";

export default function NotFound() {
    return (
        <StatusPage
            title="This page does not exist"
            body="The address may be mistyped, or the record it pointed to is no longer available to you."
        />
    );
}
