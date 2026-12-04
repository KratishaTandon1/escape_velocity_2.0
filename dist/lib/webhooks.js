"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.buildWebhookPayload = buildWebhookPayload;
function buildWebhookPayload(format, ctx) {
    const { meetingId, meetingTitle, meetingUrl, actionItem } = ctx;
    const descriptionLines = [
        `Action item captured by CallNotes from "${meetingTitle}" at ${actionItem.timestampLabel}.`,
        `Owner: ${actionItem.owner || "Unassigned"}`,
        actionItem.dueDate ? `Due date: ${actionItem.dueDate}` : null,
        meetingUrl ? `Meeting notes: ${meetingUrl}` : null,
    ].filter(Boolean);
    if (format === "jira") {
        return {
            fields: {
                project: { key: "CALL" },
                summary: actionItem.task,
                description: {
                    type: "doc",
                    version: 1,
                    content: [
                        {
                            type: "paragraph",
                            content: [{ type: "text", text: descriptionLines.join("\n") }],
                        },
                    ],
                },
                issuetype: { name: "Task" },
                ...(actionItem.dueDate ? { duedate: actionItem.dueDate } : {}),
                labels: ["callnotes", `meeting-${meetingId}`],
            },
            metadata: {
                source: "callnotes",
                meetingId,
                actionItemId: actionItem.id,
                owner: actionItem.owner,
                timestamp: actionItem.timestampLabel,
            },
        };
    }
    if (format === "azure_devops") {
        const ops = [
            { op: "add", path: "/fields/System.Title", value: actionItem.task },
            {
                op: "add",
                path: "/fields/System.Description",
                value: descriptionLines.join("<br/>"),
            },
            {
                op: "add",
                path: "/fields/System.Tags",
                value: `callnotes; meeting-${meetingId}`,
            },
        ];
        if (actionItem.owner && actionItem.owner !== "Unassigned") {
            ops.push({
                op: "add",
                path: "/fields/System.AssignedTo",
                value: actionItem.owner,
            });
        }
        if (actionItem.dueDate) {
            ops.push({
                op: "add",
                path: "/fields/Microsoft.VSTS.Scheduling.DueDate",
                value: actionItem.dueDate,
            });
        }
        // Azure DevOps work item creation expects a JSON Patch array; wrap cleanly or return patch object
        return {
            contentType: "application/json-patch+json",
            operations: ops,
        };
    }
    // Generic JSON format
    return {
        event: "callnotes.action_item",
        meetingId,
        meetingTitle,
        meetingUrl: meetingUrl ?? null,
        actionItem: {
            id: actionItem.id,
            task: actionItem.task,
            owner: actionItem.owner,
            dueDate: actionItem.dueDate,
            timestamp: actionItem.timestampLabel,
            completed: actionItem.completed,
        },
        sentAt: new Date().toISOString(),
    };
}
