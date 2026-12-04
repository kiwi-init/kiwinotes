// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "KiwiHelper",
    // O português é a língua de origem dos textos do helper; o inglês vem do mesmo catálogo (spec #28171, T28192).
    defaultLocalization: "pt",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "kiwi-helper", targets: ["kiwi-helper"]),
        .executable(name: "kiwi-ipc-probe", targets: ["kiwi-ipc-probe"]),
        // O app do Serviço "Adicionar ao dicionário do Kiwi" (spec #71 B, T601), em Contents/Helpers/ do .app.
        .executable(name: "kiwi-service", targets: ["kiwi-service"]),
        // For spikes/stt-bench (in commit 2d5493a2; see docs/arquivo.md), which reruns the transcript's post-processing on its results (T51).
        .library(name: "KiwiHelperCore", targets: ["KiwiHelperCore"]),
        // The same Whisper runtime as the helper's precise mode, for spikes/stt-bench (T6602; in commit 2d5493a2).
        .library(name: "TranscribeCpp", targets: ["TranscribeCpp"]),
        // A notificação do app (spec #9839): o processo do app carrega por `bun:ffi`, ao lado do helper em bin/.
        .library(name: "KiwiNotify", type: .dynamic, targets: ["KiwiNotify"]),
    ],
    dependencies: [
        // Parakeet on the Neural Engine (ADR 0003, ADR 0004). A fixed release, not VoiceInk's `main`.
        .package(url: "https://github.com/FluidInference/FluidAudio.git", exact: "0.18.2"),
    ],
    targets: [
        // Pure logic: IPC framing, hotkey gestures, levels, WAV, the transcript's post-processing.
        // Everything here is covered by `swift test`.
        // Os textos na tela (a pílula, os cartões, as permissões) num catálogo por língua: `HelperLocale`.
        .target(name: "KiwiHelperCore", resources: [.process("Localizable.xcstrings")]),
        // transcribe.cpp (MIT) for the precise mode's Whisper (T6602, ADR 0003): the release's xcframework, a static
        // libtranscribe with Metal, and its Swift wrapper copied from `bindings/swift` at the same tag (no SwiftPM
        // mirror is published yet).
        .binaryTarget(
            name: "CTranscribe",
            url: "https://github.com/handy-computer/transcribe.cpp/releases/download/v0.4.1/TranscribeCpp.xcframework.zip",
            checksum: "fb5646e564036a6c49659e3efcf72eb567af20da31b8569045c9a08181d35126"
        ),
        .target(
            name: "TranscribeCpp",
            dependencies: ["CTranscribe"],
            exclude: ["LICENSE"],
            linkerSettings: [
                .linkedLibrary("c++"),
                .linkedLibrary("z"),
                .linkedFramework("Accelerate"),
                .linkedFramework("Foundation"),
                .linkedFramework("Metal"),
                .linkedFramework("MetalKit"),
            ]
        ),
        // Local OCR (T2709): Vision for images and scanned pages, PDFKit for a PDF's own text. No model, no network.
        .target(name: "KiwiOCR"),
        // Exportar nota em PDF (T2684): um WKWebView fora da tela, sem janela, imprime o HTML que o app gera.
        .target(name: "KiwiExport"),
        // A notificação quando o agente espera uma resposta (spec #9839, T10525). Nunca pede a permissão sozinha.
        // Também o "Abrir ao iniciar a sessão" (issue #3, T36876): o `SMAppService.mainApp` precisa do processo do app.
        // E o app padrão de Markdown (spec #1141 B, T1338): o botão pergunta se este `.app` abre `.md`.
        .target(name: "KiwiNotify", linkerSettings: [.linkedFramework("UserNotifications"), .linkedFramework("ServiceManagement"), .linkedFramework("AppKit"), .linkedFramework("CoreServices"), .linkedFramework("UniformTypeIdentifiers")]),
        // The sidecar the Bun app starts with `--socket <path>`.
        .executableTarget(
            name: "kiwi-helper",
            dependencies: ["KiwiHelperCore", "KiwiOCR", "KiwiExport", "TranscribeCpp", .product(name: "FluidAudio", package: "FluidAudio")],
            exclude: ["Info.plist"],
            linkerSettings: [
                // Embeds Info.plist (NSMicrophoneUsageDescription) so macOS can ask for the mic.
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist",
                              "-Xlinker", "Sources/kiwi-helper/Info.plist"]),
            ]
        ),
        // The Service app (spec #71 B, T601): only KiwiHelperCore, no audio, no FluidAudio, no permission.
        .executableTarget(name: "kiwi-service", dependencies: ["KiwiHelperCore"]),
        // Dev tool that plays the Bun side: listens on the socket, starts kiwi-helper, prints what arrives.
        .executableTarget(name: "kiwi-ipc-probe", dependencies: ["KiwiHelperCore"]),
        .testTarget(name: "KiwiHelperCoreTests", dependencies: ["KiwiHelperCore"]),
        .testTarget(name: "KiwiOCRTests", dependencies: ["KiwiOCR"]),
        // O app padrão de Markdown (spec #1141 B, T1338) contra um macOS falso.
        .testTarget(name: "KiwiNotifyTests", dependencies: ["KiwiNotify"]),
        .testTarget(name: "KiwiExportTests", dependencies: ["KiwiExport"]),
    ]
)
