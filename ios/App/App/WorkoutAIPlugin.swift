import Capacitor

/// Lets the web code in src/native.ts call Apple's on-device model.
@objc(WorkoutAIPlugin)
class WorkoutAIPlugin: CAPInstancePlugin, CAPBridgedPlugin {
    let identifier = "WorkoutAIPlugin"
    let jsName = "WorkoutAI"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "coach", returnType: CAPPluginReturnPromise),
    ]

    @objc func status(_ call: CAPPluginCall) { call.resolve(["status": WorkoutAI.status]) }

    @objc func read(_ call: CAPPluginCall) {
        let list = (call.getArray("exercises") ?? []).compactMap { $0 as? [String: Any] }.map {
            WorkoutAI.Exercise(name: $0["name"] as? String ?? "", aliases: $0["aliases"] as? [String] ?? [], bodyweight: $0["bodyweight"] as? Bool ?? false)
        }
        let note = call.getString("note") ?? ""
        answer(call, failed: "Apple Intelligence couldn’t read that. Try again, or write each set like 105x8.") {
            let workout = try await WorkoutAI.read(note: note, exercises: list)
            return ["json": String(decoding: try JSONEncoder().encode(workout), as: UTF8.self)]
        }
    }

    @objc func coach(_ call: CAPPluginCall) {
        let question = call.getString("question") ?? "", facts = call.getString("facts") ?? ""
        answer(call, failed: "Apple Intelligence couldn’t answer that. Try again, or ask another way.") { ["answer": try await WorkoutAI.coach(question: question, facts: facts)] }
    }

    private func answer(_ call: CAPPluginCall, failed: String, _ work: @escaping () async throws -> [String: Any]) {
        Task {
            do { call.resolve(try await work()) }
            catch let problem as WorkoutAI.Problem { call.reject(problem.localizedDescription) }
            catch {
                NSLog("WorkoutAI: %@", String(describing: error))
                call.reject(failed)
            }
        }
    }
}

class AppViewController: CAPBridgeViewController {
    override func capacitorDidLoad() { bridge?.registerPluginInstance(WorkoutAIPlugin()) }
}
