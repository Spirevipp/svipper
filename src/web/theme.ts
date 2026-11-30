import { Effect, Queue, Schema, Stream } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Command, Subscription } from "foldkit"

import { Message, ThemeMode, ThemePreferences, type Model } from "./model"

const themeKey = "svipper-theme"
const schemeQuery = "(prefers-color-scheme: dark)"
const defaultTheme = "svipper-default" as const
const decodeTheme = Schema.decodeUnknownOption(Schema.fromJsonString(ThemePreferences))

const systemScheme = (matches: boolean) => matches ? "dark" : "light"

export const readSystemTheme = () => systemScheme(window.matchMedia(schemeQuery).matches)

export const activeTheme = ({ theme, systemTheme }: Pick<Model, "theme" | "systemTheme">) =>
  theme.mode === "auto" ? systemTheme : theme.mode

export const LoadTheme = KeyValueStore.KeyValueStore.use((store) => store.get(themeKey)).pipe(
  Effect.catch(() => Effect.succeed(undefined)),
  Effect.map((saved): ThemePreferences => {
    const preferences = decodeTheme(saved)
    if (preferences._tag === "Some") return preferences.value
    return {
      mode: Schema.is(ThemeMode)(saved) ? saved : "dark",
      themes: { light: defaultTheme, dark: defaultTheme },
    }
  }),
)

export const StoreTheme = Command.define("StoreTheme", {
  args: { theme: ThemePreferences },
  messages: [Message.StoredTheme],
  execute: ({ theme }) => KeyValueStore.KeyValueStore.use((store) => store.set(themeKey, JSON.stringify(theme))).pipe(
    Effect.ignore, Effect.as(Message.StoredTheme()),
  ),
})

export const themeSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  systemAppearance: entry({}, {
    modelToDependencies: () => ({}),
    dependenciesToStream: () => Stream.callback<typeof Message.SystemThemeChanged.Type>((queue) => Effect.acquireRelease(
      Effect.sync(() => {
        const query = window.matchMedia(schemeQuery)
        const update = () => Queue.offerUnsafe(queue, Message.SystemThemeChanged({ theme: systemScheme(query.matches) }))
        query.addEventListener("change", update)
        update()
        return () => query.removeEventListener("change", update)
      }),
      (cleanup) => Effect.sync(cleanup),
    )),
  }),
}))
