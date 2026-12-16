/**
 * Topics of the `McpSocketAdapter`, one per notification `subscriptions/listen` delivers. `resources/updated` takes
 * the URI of the resource as its payload, `{ uri }`.
 */
export const McpTopics = {
  /** `notifications/tools/list_changed`: the server added, removed or changed tools */
  toolsListChanged: "tools/list_changed",
  /** `notifications/prompts/list_changed`: the server added, removed or changed prompts */
  promptsListChanged: "prompts/list_changed",
  /** `notifications/resources/list_changed`: the server added or removed resources */
  resourcesListChanged: "resources/list_changed",
  /** `notifications/resources/updated`: the content of the resource with the URI of the payload changed */
  resourceUpdated: "resources/updated",
} as const;

/** The notification method of every topic */
export const mcpTopicMethods = {
  [McpTopics.toolsListChanged]: "notifications/tools/list_changed",
  [McpTopics.promptsListChanged]: "notifications/prompts/list_changed",
  [McpTopics.resourcesListChanged]: "notifications/resources/list_changed",
  [McpTopics.resourceUpdated]: "notifications/resources/updated",
} as const;

/** The flag of the `subscriptions/listen` filter that turns on each list topic */
export const mcpListTopicFilters = {
  [McpTopics.toolsListChanged]: "toolsListChanged",
  [McpTopics.promptsListChanged]: "promptsListChanged",
  [McpTopics.resourcesListChanged]: "resourcesListChanged",
} as const;

export const mcpListenMethod = "subscriptions/listen";
export const mcpAcknowledgedMethod = "notifications/subscriptions/acknowledged";
