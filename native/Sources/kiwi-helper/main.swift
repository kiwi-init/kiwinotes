import AppKit
import Foundation
import KiwiExport
import KiwiHelperCore

let usage = """
usage: kiwi-helper --socket <path> [--dump-wav <dir>]
       kiwi-helper --stdio [--dump-wav <dir>]
       kiwi-helper --transcribe <file.wav>… [--dictionary <file>] [--language auto|pt|en] [--vad] [--ctc]
       kiwi-helper --meeting <file.wav> [--asr stream|batch|none | --whisper <model.gguf>] [--chunk-vad] [--diarizer sortformer|lseend|vbx|none] [--realtime]

  --socket <path>   connect to the app's unix socket (the app listens; NDJSON v1, see docs/adr/0001-ipc.md)
  --stdio           talk NDJSON over stdin/stdout instead, for manual testing
  --headless        for the agents' CLI (T1739): no hotkey tap, no pill, no mic, no permission asks, dry-run inserts
  --dump-wav <dir>  also save each recording as 16 kHz WAV there (for the STT benchmark; never inside the repo)
  --overlay-snapshot <dir> [--locale pt|en]  render the dictation pill, the meeting panel and the learn card in each state as PNGs
                    there, in that language (default pt), then exit
  --mic-users       print the processes taking mic input now, as JSON, and exit (R2): reads CoreAudio's process
                    list only, never opens the mic and asks for no permission
  --ocr <file>…     read the text in images and PDFs with Vision and PDFKit (T2709), one JSON line each, and exit;
                    no session, no mic, no permission asks (for the app's OCR queue, which runs it at background priority)
  --export-pdf <in.html> <out.pdf>  print a note's HTML to PDF in an off-screen WebKit view (T2684), then exit;
                    no window, no network, no permission asks
  --cat-probe <dir> [--backend auto|webgl2|none] [--blocked <url>] [--hold <s>] [--estado <e>] [--glass-cpu <s>]  load the Kiwi-cat
                    overlay page (spec #9810) the way the app does, in a window outside every screen: the cold load,
                    show → first frame, and (with --blocked) a fetch, a WebSocket and a navigation that must be refused;
                    (with --glass-cpu, spec #33) the helper's CPU with the bubble's glass off, still and moving;
                    one JSON line, then exit. No mic, no hotkey, no permission asks, nothing on screen
  --glass-probe <dir> [--page <dist/catoverlay>] [--shots] [--opens <n>] [--cpu <s>]  the liquid glass on and off (spec #33, T1298):
                    the pill, the dictionary card, the meeting panel and the cat's bubble in windows outside every
                    screen; --shots: prints with the glass, with "Reduce transparency" switched on and off while they
                    are open (injected, the Mac's setting untouched) and as on macOS 25, and how much the backdrop
                    shows through; --opens: the bubble's first open, n times from scratch, each one in the glass
                    (T1965); --cpu: the CPU of each scene, with the glass of the current rule (KIWI_GLASS=off);
                    --film reuniao|cartao|pilula|balao [--film-reduce-motion]: the meeting panel, the dictionary card,
                    the dictation pill or the Kiwi bubble (with --page) on the glass, frame by frame (PNGs) on three
                    backdrops (T3021, T3020); exits 1 if a window ever reaches a screen
  --island-probe <dir> [--scenes abrir,clique,gravacao,audio-do-mac,kiwi-cresce,kiwi-gato] [--screens notch,no-notch] [--backdrops foto,claro,escuro]
                    [--cat-page <dist/catoverlay>] (the cat page, for the kiwi-gato scene and the cat-form checks)
                    [--appearances black,glass] [--reduce-motion] [--checks] [--margins] [--island-cpu <s>]  the island in the notch
                    (spec #1957, T2439) in a window outside every screen, with an invented screen and a simulated pointer:
                    each scene as 30 fps PNGs; --checks: the hover timings, the click-through, the switch and the
                    accessibility rules; --margins: the inner margin of each still state of the scenes, instead of the
                    frames (spec #4418); --island-cpu: the CPU of each still scene. One JSON line; exits 1 if a check fails
  --transcribe      transcribe 16 kHz mono WAV files the way a dictation is, one JSON line each, and exit
                    (--dictionary: one term per line; --ctc: also the CTC rescoring, on in the app since
                    T1973; downloads the model the first time and waits for it)
  --meeting-live <file.wav> [--realtime] [--output speaker|headphones] [--capture <Hz>] [--language pt|en] [--segments-live] [--linger <s>]
                    the R3 pipeline as the app runs it (two streaming ASRs, live Sortformer, echo filter, VBx at the
                    end) over a 2-channel WAV, as `score.ts` lines plus the raw `segment`s (T4943). No mic, no sound,
                    no spool. --capture: through the capture's resampler from that rate first; --language: a hint
                    the app doesn't pass (T20237, bench only); --segments-live: each final `segment` as it comes out, not at
                    the end, and --linger: alive that long after the end (T21014, for the meeting's RAM in `mem:scenarios`).
  --meeting         measure the meeting pipeline (T4926, spec #4823) on a 2-channel 16 kHz WAV (0 = you, 1 = the
                    others): streaming or batch ASR per channel and diarization of channel 1, JSON lines, and exit.
                    No mic, no sound. --realtime feeds the stream at real-time pace, for the true lag.
"""

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("kiwi-helper: \(message)\n".utf8))
    exit(2)
}

var socketPath: String?
var useStdio = false
var headless = ProcessInfo.processInfo.environment["KIWI_HEADLESS"] == "1"
var dumpDirectory: URL?
var transcribeFiles: [String] = []
var ocrFiles: [String] = []
var exportPDF: (String, String)?
var catProbe: CatOverlayProbe.Options?
var glassProbe: GlassProbe.Options?
var islandProbe: IslandProbe.Options?
var dictionaryFile: String?
var language = TranscriptionLanguage.auto
var useVAD = false
var useCTC = false
var meeting: MeetingBench.Options?
var meetingLive: MeetingLiveRun.Options?
var args = CommandLine.arguments.dropFirst().makeIterator()
while let arg = args.next() {
    switch arg {
    case "--socket":
        guard let path = args.next() else { fail("--socket needs a path") }
        socketPath = path
    case "--stdio": useStdio = true
    case "--headless": headless = true
    case "--dump-wav":
        guard let path = args.next() else { fail("--dump-wav needs a folder") }
        let dir = URL(fileURLWithPath: path, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
        } catch {
            fail("can't create \(dir.path): \(error)")
        }
        dumpDirectory = dir
    case "--render-cues":
        // T5833: os sons propostos em WAV, para a pessoa ouvir. Só escreve arquivos: não toca nada.
        guard let path = args.next() else { fail("--render-cues needs a folder") }
        let dir = URL(fileURLWithPath: path, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            for recipe in CueRecipe.proposals {
                for cue in Cue.allCases {
                    let file = dir.appendingPathComponent("\(recipe.name)-\(cue == .start ? "inicio" : "fim").wav")
                    try WAV.encode(samples: CueSynth.render(recipe, cue), sampleRate: 44_100).write(to: file)
                    print(file.path)
                }
            }
        } catch {
            fail("can't render the cues in \(dir.path): \(error)")
        }
        exit(0)
    case "--overlay-snapshot":
        guard let path = args.next() else { fail("--overlay-snapshot needs a folder") }
        let dir = URL(fileURLWithPath: path, isDirectory: true)
        if args.next() == "--locale" {
            guard let locale = args.next(), HelperLocale.set(locale) else { fail("--locale takes pt or en") }
        }
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try MainActor.assumeIsolated {
                try OverlaySnapshots.write(to: dir)
                try MeetingSnapshots.write(to: dir)
                try LearnSnapshots.write(to: dir)
            }
        } catch {
            fail("can't write snapshots to \(dir.path): \(error)")
        }
        print("wrote overlay snapshots to \(dir.path)")
        exit(0)
    case "--mic-users":
        guard let users = MicListener.readOnce() else { fail("can't read CoreAudio's process list (macOS 14.2+)") }
        let apps = MeetingApps()
        let list = users.sorted { $0.pid < $1.pid }.map { user -> [String: Any] in
            var fields: [String: Any] = ["pid": Int(user.pid), "bundleId": user.bundleId]
            if let app = apps.match(user.bundleId) { fields["meeting"] = app.name }
            return fields
        }
        let data = try! JSONSerialization.data(withJSONObject: list, options: [.sortedKeys])
        print(String(decoding: data, as: UTF8.self))
        exit(0)
    case "--export-pdf":
        guard let input = args.next(), let output = args.next() else { fail("--export-pdf needs <in.html> <out.pdf>") }
        exportPDF = (input, output)
    case "--cat-probe":
        guard let dir = args.next() else { fail("--cat-probe needs the page's folder") }
        catProbe = CatOverlayProbe.Options(dir: dir)
    case "--backend":
        guard let v = args.next(), ["auto", "webgl2", "none"].contains(v), catProbe != nil else { fail("--backend auto|webgl2|none, after --cat-probe") }
        catProbe?.backend = v
    case "--blocked":
        guard let v = args.next(), catProbe != nil else { fail("--blocked <url>, after --cat-probe") }
        catProbe?.blocked = v
    case "--hold":
        guard let v = args.next(), let s = Double(v), catProbe != nil else { fail("--hold <seconds>, after --cat-probe") }
        catProbe?.hold = s
    case "--paused":
        guard catProbe != nil else { fail("--paused, after --cat-probe") }
        catProbe?.paused = true
    case "--estado":
        guard let v = args.next(), catProbe != nil else { fail("--estado <state>, after --cat-probe") }
        catProbe?.estado = v
    case "--glass-cpu":
        guard let v = args.next(), let s = Double(v), s > 0, catProbe != nil else { fail("--glass-cpu <seconds>, after --cat-probe") }
        catProbe?.glassCpu = s
    case "--glass-probe":
        guard let dir = args.next() else { fail("--glass-probe needs an output folder") }
        glassProbe = GlassProbe.Options(dir: dir)
    case "--page":
        guard let v = args.next(), glassProbe != nil else { fail("--page <dist/catoverlay>, after --glass-probe") }
        glassProbe?.page = v
    case "--shots":
        guard glassProbe != nil else { fail("--shots, after --glass-probe") }
        glassProbe?.shots = true
    case "--cpu":
        guard let v = args.next(), let s = Double(v), s > 0, glassProbe != nil else { fail("--cpu <seconds>, after --glass-probe") }
        glassProbe?.cpu = s
    case "--island-probe":
        guard let dir = args.next() else { fail("--island-probe needs an output folder") }
        islandProbe = IslandProbe.Options(dir: dir)
    case "--scenes", "--screens", "--backdrops", "--appearances":
        guard let v = args.next(), islandProbe != nil else { fail("\(arg) <a,b>, after --island-probe") }
        let list = v.split(separator: ",").map(String.init)
        switch arg {
        case "--scenes": islandProbe?.scenes = list
        case "--screens": islandProbe?.screens = list
        case "--backdrops": islandProbe?.backdrops = list
        default: islandProbe?.appearances = list
        }
    case "--reduce-motion":
        guard islandProbe != nil else { fail("--reduce-motion, after --island-probe") }
        islandProbe?.reduceMotion = true
    case "--checks":
        guard islandProbe != nil else { fail("--checks, after --island-probe") }
        islandProbe?.checks = true
    case "--margins":
        // A margem interna de cada estado parado das cenas, no lugar dos quadros (spec #4418).
        guard islandProbe != nil else { fail("--margins, after --island-probe") }
        islandProbe?.margins = true
    case "--cat-page":
        // A página do gato (o `dist/catoverlay` do app): a cena "kiwi-gato" e as conferências da forma B (T2441).
        guard let v = args.next(), islandProbe != nil else { fail("--cat-page <dist/catoverlay>, after --island-probe") }
        islandProbe?.catPage = v
    case "--island-cpu":
        guard let v = args.next(), let s = Double(v), s > 0, islandProbe != nil else { fail("--island-cpu <seconds>, after --island-probe") }
        islandProbe?.cpu = s
    case "--opens":
        guard let v = args.next(), let n = Int(v), n > 0, glassProbe != nil else { fail("--opens <n>, after --glass-probe") }
        glassProbe?.opens = n
    case "--film":
        guard let v = args.next(), let scene = GlassFilm.Scene(rawValue: v), glassProbe != nil else { fail("--film reuniao|cartao|pilula|balao, after --glass-probe") }
        glassProbe?.film = scene
    case "--film-reduce-motion":
        // O nome é do filme: o `--reduce-motion` é da ilha (`--island-probe`), e os dois `case` batiam (lead #3906).
        guard glassProbe?.film != nil else { fail("--film-reduce-motion, after --film") }
        glassProbe?.reduceMotion = true
    case "--ocr":
        guard let path = args.next() else { fail("--ocr needs a file") }
        ocrFiles.append(path)
    case _ where !arg.hasPrefix("-") && !ocrFiles.isEmpty:
        ocrFiles.append(arg)
    case "--transcribe":
        guard let path = args.next() else { fail("--transcribe needs a file") }
        transcribeFiles.append(path)
    case "--dictionary":
        guard let path = args.next() else { fail("--dictionary needs a file") }
        dictionaryFile = path
    case "--language":
        guard let name = args.next(), let value = TranscriptionLanguage(rawValue: name) else { fail("--language auto|pt|en") }
        language = value
    case "--meeting":
        guard let path = args.next() else { fail("--meeting needs a file") }
        meeting = MeetingBench.Options(path: path)
    case "--asr":
        guard let v = args.next(), let mode = MeetingBench.ASRMode(rawValue: v), meeting != nil else { fail("--asr stream|batch|none, after --meeting") }
        meeting?.asr = mode
    case "--whisper":
        guard let v = args.next(), meeting != nil else { fail("--whisper <model.gguf>, after --meeting") }
        meeting?.asr = .whisper
        meeting?.whisperModel = v
    case "--chunk-vad":
        guard meeting != nil else { fail("--chunk-vad, after --meeting (batch or --whisper)") }
        meeting?.chunkVAD = true
    case "--diarizer":
        guard let v = args.next(), let kind = MeetingBench.DiarizerKind(rawValue: v), meeting != nil else { fail("--diarizer sortformer|lseend|vbx|none, after --meeting") }
        meeting?.diarizer = kind
    case "--meeting-live":
        guard let path = args.next() else { fail("--meeting-live needs a file") }
        meetingLive = MeetingLiveRun.Options(path: path)
    case "--output":
        guard let v = args.next(), ["speaker", "headphones", "unknown"].contains(v), meetingLive != nil else { fail("--output speaker|headphones, after --meeting-live") }
        meetingLive?.output = v
    case "--capture":
        guard let v = args.next(), let rate = Double(v), rate >= 8_000, meetingLive != nil else { fail("--capture <Hz>, after --meeting-live") }
        meetingLive?.captureRate = rate
    case "--segments-live":
        guard meetingLive != nil else { fail("--segments-live, after --meeting-live") }
        meetingLive?.segmentsLive = true
    case "--linger":
        guard let v = args.next(), let seconds = Double(v), seconds >= 0, meetingLive != nil else { fail("--linger <seconds>, after --meeting-live") }
        meetingLive?.linger = seconds
    case "--realtime":
        meeting?.realtime = true
        meetingLive?.realtime = true
    case "--vad": useVAD = true
    case "--ctc": useCTC = true
    case _ where !arg.hasPrefix("-") && !transcribeFiles.isEmpty:
        transcribeFiles.append(arg)
    case "-h", "--help":
        print(usage)
        exit(0)
    default:
        fail("unknown option \(arg)\n\(usage)")
    }
}

if !ocrFiles.isEmpty {
    exit(OCRFiles.run(ocrFiles))
}

if let islandProbe {
    // T2439: a ilha fora da tela.
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in exit(await IslandProbe.run(islandProbe)) }
    app.run()
}
if let glassProbe {
    // T1298: o vidro ligado e desligado, fora da tela.
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    Task { @MainActor in exit(await GlassProbe.run(glassProbe)) }
    app.run()
}
if let catProbe {
    // Como o `--export-pdf`: sem Dock e sem janela na tela; a do gato fica fora de todas as telas.
    NSApplication.shared.setActivationPolicy(.prohibited)
    Task { @MainActor in exit(await CatOverlayProbe.run(catProbe)) }
    NSApplication.shared.run()
}

if let (input, output) = exportPDF {
    // Um app sem Dock nem janela: o WebKit precisa do run loop do AppKit, nada mais (T2684).
    NSApplication.shared.setActivationPolicy(.prohibited)
    Task { @MainActor in
        do {
            let data = try await PDFExport.render(htmlFile: URL(fileURLWithPath: input))
            try data.write(to: URL(fileURLWithPath: output), options: .withoutOverwriting)
            exit(0)
        } catch {
            FileHandle.standardError.write(Data("kiwi-helper: export-pdf: \(error)\n".utf8))
            exit(1)
        }
    }
    NSApplication.shared.run()
}

/// T22375: o `--dictionary` também vale nas medidas da reunião.
func meetingDictionary() -> TranscriptDictionary {
    guard let dictionaryFile else { return .empty }
    guard let read = TranscribeFiles.readDictionary(dictionaryFile) else { exit(2) }
    return read
}

if var meeting {
    meeting.dictionary = meetingDictionary()
    meeting.ctc = useCTC
    Task { [meeting] in exit(await MeetingBench.run(meeting)) }
    CFRunLoopRun()
}

if var meetingLive {
    meetingLive.language = language
    meetingLive.dictionary = meetingDictionary()
    Task { exit(await MeetingLiveRun.run(meetingLive)) }
    CFRunLoopRun()
}

if !transcribeFiles.isEmpty {
    let files = transcribeFiles, dictionary = dictionaryFile, lang = language, vad = useVAD, ctc = useCTC
    Task {
        exit(await TranscribeFiles.run(files, dictionaryFile: dictionary, language: lang, vad: vad, ctc: ctc))
    }
    CFRunLoopRun()
}

let connection: SocketConnection
if let socketPath {
    do {
        connection = try SocketConnection.connect(path: socketPath)
    } catch {
        fail("can't connect to \(socketPath): \(error)")
    }
} else if useStdio {
    connection = SocketConnection(fd: STDIN_FILENO, writeFD: STDOUT_FILENO)
} else {
    fail(usage)
}

// AppKit for the overlay panel. Accessory: no Dock icon, no menu bar, never activates by itself.
let app = NSApplication.shared
// Headless (T1739): prohibited, so it never shows anything on screen.
app.setActivationPolicy(headless ? .prohibited : .accessory)

let meetingDirectory = socketPath.map { URL(fileURLWithPath: $0).deletingLastPathComponent().appendingPathComponent("meeting-buffer", isDirectory: true) }
let recoveryDirectory = ProcessInfo.processInfo.environment["KIWI_RECOVERY_DIR"].map { URL(fileURLWithPath: $0, isDirectory: true) }
let helper = Helper(connection: connection, dumpDirectory: dumpDirectory, headless: headless, meetingDirectory: meetingDirectory, recoveryDirectory: recoveryDirectory)
helper.run()
app.run()
