# Changelog

## [0.5.0](https://github.com/scalar/galaxy-cli/compare/v0.4.0...v0.5.0) (2026-12-11)


### Features

* **api:** update SDK surface (14 changes) ([af62048](https://github.com/scalar/galaxy-cli/commit/af6204849b9f3f61fd283243b6edb76bc48ded04))


### Chores

* **api:** regenerate SDK ([836be14](https://github.com/scalar/galaxy-cli/commit/836be142c90df378c954d710cd2eca218e56c0f1))
* **api:** update generated SDK content ([3bb9812](https://github.com/scalar/galaxy-cli/commit/3bb98125a36d18fef1e07c90f2fc6b3af32d6034))

## [0.4.0](https://github.com/scalar/galaxy-cli/compare/v0.3.2...v0.4.0) (2026-11-25)


### ⚠ BREAKING CHANGES

* **api:** 2 breaking changes to the SDK surface.
    - Response of `planets.list` changed from `paginated_resource` to an unnamed `application/json` body.
    - Removed schema `paginated_resource`.
* **api:** 5 breaking changes to the SDK surface.
    - Removed operation `planets.listAllData` (`GET /planets`).
    - Removed operation `planets.delteImage` (`POST /planets/{planetId}/image`).
    - Removed schema `ListAllDataResponseHeaders`.
    - Removed schema `DelteImageResponseHeaders`.
    - Removed schema `DelteImageStatus400ResponseHeaders`.

### Features

* **api:** remove operation planets.listAllData (+9 more changes) ([4cc78c1](https://github.com/scalar/galaxy-cli/commit/4cc78c12273c27492e4de41bb87960a7b16e5856))
* **api:** update response of planets.list (+2 more changes) ([1461677](https://github.com/scalar/galaxy-cli/commit/146167719813729e24fe102dfee75257cd6ee91b))


### Chores

* **api:** regenerate SDK ([67f89bc](https://github.com/scalar/galaxy-cli/commit/67f89bce69e6d298c197118d2fc6a8d4d2d6a670))
* **api:** regenerate SDK ([cc03a5b](https://github.com/scalar/galaxy-cli/commit/cc03a5b590ccecb69f09251735e3ad9be10281bd))
* **api:** regenerate SDK ([0c5920e](https://github.com/scalar/galaxy-cli/commit/0c5920e82183da79885667388432b6fce11e3acb))

## [0.3.2](https://github.com/scalar/galaxy-cli/compare/v0.3.1...v0.3.2) (2026-10-07)


### Chores

* **api:** regenerate SDK ([fec2a2b](https://github.com/scalar/galaxy-cli/commit/fec2a2b07db9f7b7ff02b133529e2d75517142dc))

## [0.3.1](https://github.com/scalar/galaxy-cli/compare/v0.3.0...v0.3.1) (2026-10-02)


### Chores

* **api:** regenerate SDK ([f2b5b18](https://github.com/scalar/galaxy-cli/commit/f2b5b188396318b95ff6cb3d1aeb4b875f798d6f))
* **api:** update generated SDK content ([c861bdb](https://github.com/scalar/galaxy-cli/commit/c861bdb763144c3557048022762814b04bf306b1))

## [0.3.0](https://github.com/scalar/galaxy-cli/compare/v0.2.4...v0.3.0) (2026-09-15)


### ⚠ BREAKING CHANGES

* **api:** 3 breaking changes to the SDK surface.
    - Property `planet.habitabilityIndex` type changed from `number<float>` to `number<float>`.
    - Property `planet.physicalProperties` type changed from `object` to `object`.
    - Property `planet.atmosphere` type changed from `Array<object>` to `Array<object>`.

### Features

* **api:** update property planet.habitabilityIndex (+3 more changes) ([8f747ec](https://github.com/scalar/galaxy-cli/commit/8f747ec8cf5731f5f9216522c320315c5522de52))


### Chores

* **api:** update generated SDK content ([e67dec8](https://github.com/scalar/galaxy-cli/commit/e67dec80245f06d59127065f339e7ba37e0a61b9))

## [0.2.4](https://github.com/scalar/galaxy-cli/compare/v0.2.3...v0.2.4) (2026-09-01)


### Chores

* **api:** regenerate SDK ([56d4dbd](https://github.com/scalar/galaxy-cli/commit/56d4dbd0eaa86bf159174ad9140dc95f3f57bcd0))

## [0.2.3](https://github.com/scalar/galaxy-cli/compare/v0.2.2...v0.2.3) (2026-08-31)


### Chores

* **api:** regenerate SDK ([23babbe](https://github.com/scalar/galaxy-cli/commit/23babbe3d4ae1a5816c9748aa0d45d32e033d363))
* **api:** update generated SDK content ([b904fe6](https://github.com/scalar/galaxy-cli/commit/b904fe6c30c306b000a2839a0b3fb70ebca25f70))

## [0.2.2](https://github.com/scalar/galaxy-cli/compare/v0.2.1...v0.2.2) (2026-08-28)


### Chores

* **api:** update generated SDK content ([992a1b6](https://github.com/scalar/galaxy-cli/commit/992a1b68d563ab3d8d48507b095ae91ddb563d2c))

## [0.2.1](https://github.com/scalar/galaxy-cli/compare/v0.2.0...v0.2.1) (2026-08-28)


### Chores

* **api:** update generated SDK content ([65ee98a](https://github.com/scalar/galaxy-cli/commit/65ee98a8420cf20a709a5f3d32f785c3a0b08631))

## [0.2.0](https://github.com/scalar/galaxy-cli/compare/v0.1.0...v0.2.0) (2026-08-28)


### ⚠ BREAKING CHANGES

* **api:** Removed environment `responds_with_your_request_data`.

### Features

* **api:** initial SDK generation ([a315545](https://github.com/scalar/galaxy-cli/commit/a3155454047794b33822e93401b362ebd5a7c713))
* **api:** update SDK surface (2 changes) ([d62d532](https://github.com/scalar/galaxy-cli/commit/d62d532736790de25299379ac698d4fcee1e8312))


### Chores

* **api:** update generated SDK content ([67f46f9](https://github.com/scalar/galaxy-cli/commit/67f46f9ede5514c47ff2bfae4fb48c7f1326323f))
