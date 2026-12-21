# Changelog

## [1.0.1](https://github.com/andrewconnell/zonekeeper/compare/v1.0.0...v1.0.1) (2026-12-21)


### Bug Fixes

* say an undeclared record is left alone (PR [#53](https://github.com/andrewconnell/zonekeeper/issues/53)) ([e492dfd](https://github.com/andrewconnell/zonekeeper/commit/e492dfdbeac5aeeb5f90ef369bd9dbeb89be88fc)), closes [#12](https://github.com/andrewconnell/zonekeeper/issues/12)

## [1.0.0](https://github.com/andrewconnell/zonekeeper/compare/v0.11.0...v1.0.0) (2026-12-21)


### Bug Fixes

* **cli:** point a cf-dns import at plan (PR [#49](https://github.com/andrewconnell/zonekeeper/issues/49)) ([b4768d2](https://github.com/andrewconnell/zonekeeper/commit/b4768d2aa8a89a55fcbb10778adaaa4cf286e3a4)), closes [#12](https://github.com/andrewconnell/zonekeeper/issues/12)


### Miscellaneous Chores

* publish releases to npm latest (PR [#51](https://github.com/andrewconnell/zonekeeper/issues/51)) ([04e7dfb](https://github.com/andrewconnell/zonekeeper/commit/04e7dfb590f900c2ec02ec2b512c3acd38241fcf)), closes [#10](https://github.com/andrewconnell/zonekeeper/issues/10)

## [0.11.0](https://github.com/andrewconnell/zonekeeper/compare/v0.10.0...v0.11.0) (2026-12-20)


### Features

* recognize Ahrefs and OpenAI verification (PR [#47](https://github.com/andrewconnell/zonekeeper/issues/47)) ([48c60e4](https://github.com/andrewconnell/zonekeeper/commit/48c60e42489dfd39c0ce658474eae4ecda0c7155)), closes [#41](https://github.com/andrewconnell/zonekeeper/issues/41)

## [0.10.0](https://github.com/andrewconnell/zonekeeper/compare/v0.9.0...v0.10.0) (2026-12-20)


### Features

* **action:** log the reviewed plan apply writes (PR [#44](https://github.com/andrewconnell/zonekeeper/issues/44)) ([96b74d5](https://github.com/andrewconnell/zonekeeper/commit/96b74d530e1c95ba24e41e55cd2d833ad8e31a7f)), closes [#43](https://github.com/andrewconnell/zonekeeper/issues/43)


### Bug Fixes

* link new zone files to a schema that exists (PR [#42](https://github.com/andrewconnell/zonekeeper/issues/42)) ([913901b](https://github.com/andrewconnell/zonekeeper/commit/913901bf7655fc9d316076ffde9d76525333c5a5)), closes [#40](https://github.com/andrewconnell/zonekeeper/issues/40)

## [0.9.0](https://github.com/andrewconnell/zonekeeper/compare/v0.8.0...v0.9.0) (2026-12-19)


### Features

* recognize MTA-STS and TLS-RPT records (PR [#36](https://github.com/andrewconnell/zonekeeper/issues/36)) ([5cb1dec](https://github.com/andrewconnell/zonekeeper/commit/5cb1dec9364ce2b6b31f2bf67b227474ed2a0764)), closes [#32](https://github.com/andrewconnell/zonekeeper/issues/32)
* show the value of each change in the plan (PR [#34](https://github.com/andrewconnell/zonekeeper/issues/34)) ([987dead](https://github.com/andrewconnell/zonekeeper/commit/987deadf5fb5ff00a9f91078670dd5c65214d10e)), closes [#31](https://github.com/andrewconnell/zonekeeper/issues/31)

## [0.8.0](https://github.com/andrewconnell/zonekeeper/compare/v0.7.0...v0.8.0) (2026-12-19)


### Features

* github action with reviewed-plan apply and drift (PR [#30](https://github.com/andrewconnell/zonekeeper/issues/30)) ([7061a2a](https://github.com/andrewconnell/zonekeeper/commit/7061a2a3b2c854f0f9d0df3f69d165bb68d50a28)), closes [#9](https://github.com/andrewconnell/zonekeeper/issues/9)

## [0.7.0](https://github.com/andrewconnell/zonekeeper/compare/v0.6.0...v0.7.0) (2026-12-16)


### Features

* import, promote and init commands (PR [#28](https://github.com/andrewconnell/zonekeeper/issues/28)) ([33fbe8a](https://github.com/andrewconnell/zonekeeper/commit/33fbe8a72a73d694b636e7cd34817ca28080519e)), closes [#8](https://github.com/andrewconnell/zonekeeper/issues/8)

## [0.6.0](https://github.com/andrewconnell/zonekeeper/compare/v0.5.0...v0.6.0) (2026-12-14)


### Features

* warn when a create sits beside an undeclared record (PR [#26](https://github.com/andrewconnell/zonekeeper/issues/26)) ([46c54f9](https://github.com/andrewconnell/zonekeeper/commit/46c54f98af9cf71c9d49142c97fa19cd555b53d8)), closes [#7](https://github.com/andrewconnell/zonekeeper/issues/7)

## [0.5.0](https://github.com/andrewconnell/zonekeeper/compare/v0.4.0...v0.5.0) (2026-12-14)


### Features

* Cloudflare-owned records and DNSSEC report (PR [#24](https://github.com/andrewconnell/zonekeeper/issues/24)) ([927f42d](https://github.com/andrewconnell/zonekeeper/commit/927f42d72deab086681d55d39779c8ac45474b64)), closes [#6](https://github.com/andrewconnell/zonekeeper/issues/6)

## [0.4.0](https://github.com/andrewconnell/zonekeeper/compare/v0.3.0...v0.4.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* structured SVCB and HTTPS params (PR #22)

### Features

* structured SVCB and HTTPS params (PR [#22](https://github.com/andrewconnell/zonekeeper/issues/22)) ([2e2248d](https://github.com/andrewconnell/zonekeeper/commit/2e2248d6530cacc263ad17ea05c514ed083c6a31)), closes [#5](https://github.com/andrewconnell/zonekeeper/issues/5)

## [0.3.0](https://github.com/andrewconnell/zonekeeper/compare/v0.2.0...v0.3.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* PATCH updates; omitted comment is unmanaged (PR #20)

### Features

* PATCH updates; omitted comment is unmanaged (PR [#20](https://github.com/andrewconnell/zonekeeper/issues/20)) ([cb2860e](https://github.com/andrewconnell/zonekeeper/commit/cb2860ef4386e167b4533cad97ba9039f8533a69)), closes [#4](https://github.com/andrewconnell/zonekeeper/issues/4)

## [0.2.0](https://github.com/andrewconnell/zonekeeper/compare/v0.1.0...v0.2.0) (2026-12-13)


### ⚠ BREAKING CHANGES

* multiple zones, credentials and zone lookup (PR #17)

### Features

* multiple zones, credentials and zone lookup (PR [#17](https://github.com/andrewconnell/zonekeeper/issues/17)) ([1f939e5](https://github.com/andrewconnell/zonekeeper/commit/1f939e56ddc39ae990c4d689b4d6a34039149b46)), closes [#3](https://github.com/andrewconnell/zonekeeper/issues/3)

## [0.1.0](https://github.com/andrewconnell/zonekeeper/compare/v0.0.1...v0.1.0) (2026-12-13)


### Features

* port the cf-dns engine and its tests (PR [#15](https://github.com/andrewconnell/zonekeeper/issues/15)) ([bd86125](https://github.com/andrewconnell/zonekeeper/commit/bd8612597332cda2305dac284213ffe5157bfe47)), closes [#2](https://github.com/andrewconnell/zonekeeper/issues/2)
