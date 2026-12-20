export const ROUTES = {
  HOME: '/',
  CHATROOM: (id: string) => `/chat/${id}`,
  CREDITS: '/credits',
  CREDITS_SUCCESS: '/credits/success',
  CREDITS_FAIL: '/credits/fail',
} as const
