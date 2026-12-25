import eslintConfigPrettier from "eslint-config-prettier/flat"
import withNuxt from "./.nuxt/eslint.config.mjs"

export default withNuxt(eslintConfigPrettier, {
  rules: {
    "vue/attributes-order": ["warn", { alphabetical: true }],
    "vue/block-order": ["warn", { order: ["template", "script", "style"] }],
  },
})
