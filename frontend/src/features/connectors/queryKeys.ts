export const connectorKeys = {
  all: ['connectors'] as const,
  catalog: () => [...connectorKeys.all, 'catalog'] as const,
  chatroom: (chatroomId: number) => [...connectorKeys.all, 'chatroom', chatroomId] as const,
}
