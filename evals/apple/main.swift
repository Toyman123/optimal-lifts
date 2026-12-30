// Reads one JSON case per line, answers with one JSON result per line. Same model code as the iPhone app.
import Foundation
struct Case: Codable { var id: String; var note: String; var exercises: [WorkoutAI.Exercise] }
struct Result: Codable { var id: String; var output: WorkoutAI.Workout?; var error: String?; var ms: Int }
guard WorkoutAI.status == "ready" else { FileHandle.standardError.write(Data("Apple Intelligence: \(WorkoutAI.status)\n".utf8)); exit(2) }
while let line = readLine() {
    let item = try JSONDecoder().decode(Case.self, from: Data(line.utf8)), start = Date()
    var result = Result(id: item.id, output: nil, error: nil, ms: 0)
    do { result.output = try await WorkoutAI.read(note: item.note, exercises: item.exercises) } catch { result.error = "\(error)" }
    result.ms = Int(Date().timeIntervalSince(start) * 1000)
    print(String(decoding: try JSONEncoder().encode(result), as: UTF8.self)); fflush(stdout)
}
