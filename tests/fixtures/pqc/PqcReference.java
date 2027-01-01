// Disposable E0 reference peer. All OpenPGP formats and cryptographic operations
// are supplied by Bouncy Castle 1.87's high-level API, independent of OpenPGP.js.
import java.io.*;
import java.nio.file.*;
import java.util.*;
import org.bouncycastle.bcpg.sig.KeyFlags;
import org.bouncycastle.openpgp.api.*;
import org.bouncycastle.openpgp.api.bc.BcOpenPGPApi;

public class PqcReference {
  static final OpenPGPApi api = new BcOpenPGPApi();
  static byte[] read(Path dir, String name) throws Exception { return Files.readAllBytes(dir.resolve(name)); }
  static void require(boolean value) { if (!value) throw new IllegalStateException("REFERENCE_ASSERTION"); }
  static char[] password(Path dir, String name) throws Exception { return Files.readString(dir.resolve(name)).toCharArray(); }

  static void checkMessage(Path dir, String ciphertext, OpenPGPKey reader, char[] passphrase,
                           OpenPGPCertificate signer) throws Exception {
    OpenPGPMessageInputStream in = api.decryptAndOrVerifyMessage()
        .addDecryptionKey(reader, passphrase).addVerificationCertificate(signer)
        .process(new ByteArrayInputStream(read(dir, ciphertext)));
    byte[] clear;
    try { clear = in.readAllBytes(); }
    finally { in.close(); } // BC completes authentication and signatures here.
    {
      require(Arrays.equals(clear, read(dir, "payload.bin")));
      OpenPGPMessageInputStream.Result result = in.getResult();
      require(result.getCompressionAlgorithm() == 0);
      require(result.getEncryptionMethod().getSymmetricKeyAlgorithm() == 9);
      require(result.getEncryptionMethod().getAeadAlgorithm() == 3);
      require(result.getSignatures().size() == 1);
      OpenPGPSignature.OpenPGPDocumentSignature signature = result.getSignatures().get(0);
      require(signature.isValid() && signature.isTestedCorrect());
      require(signature.getSignature().getVersion() == 6);
      require(signature.getSignature().getKeyAlgorithm() == 30);
      require(Arrays.equals(signature.getIssuerCertificate().getFingerprint(), signer.getFingerprint()));
      Arrays.fill(clear, (byte)0);
    }
  }

  public static void main(String[] args) throws Exception {
    if (args.length != 2) throw new IllegalArgumentException("Expected operation and disposable directory");
    Path dir = Paths.get(args[1]);
    char[] passB = password(dir, "reference.pass");
    try {
      if (args[0].equals("generate")) {
        OpenPGPKey key = api.generateKey().withPrimaryKey(
          generator -> generator.generateMLDSA65Ed25519KeyPair(),
          new SignatureParameters.Callback() { public SignatureParameters apply(SignatureParameters parameters) {
            return parameters.setSignatureHashAlgorithm(10).setHashedSubpacketsFunction(subpackets -> {
            subpackets.setKeyFlags(KeyFlags.CERTIFY_OTHER | KeyFlags.SIGN_DATA);
            subpackets.setPreferredSymmetricAlgorithms(false, new int[] {9});
            subpackets.setPreferredCompressionAlgorithms(false, new int[] {0});
            subpackets.setPreferredAEADCiphersuites(false, new org.bouncycastle.bcpg.sig.PreferredAEADCiphersuites.Combination[] {
              new org.bouncycastle.bcpg.sig.PreferredAEADCiphersuites.Combination(9, 3)
            });
            return subpackets;
          }); } })
          .addEncryptionSubkey(generator -> generator.generateMLKEM768X25519KeyPair())
          .build(passB);
        Files.write(dir.resolve("reference-backup.pgp"), key.getEncoded());
        Files.write(dir.resolve("reference-cert.pgp"), key.toCertificate().getEncoded());
        System.out.println("REFERENCE_GENERATED");
      } else if (args[0].equals("roundtrip")) {
        char[] passA = password(dir, "primary.pass");
        try {
          OpenPGPKey keyB = api.readKeyOrCertificate().parseKey(read(dir, "reference-backup.pgp"));
          OpenPGPKey keyA = api.readKeyOrCertificate().parseKey(read(dir, "primary-backup.pgp"));
          OpenPGPCertificate certA = api.readKeyOrCertificate().parseCertificate(read(dir, "primary-cert.pgp"));
          // Two independent parses/restores must read the exact same JS message.
          checkMessage(dir, "primary-message.pgp", keyB, passB, certA);
          checkMessage(dir, "primary-message.pgp", keyA, passA, certA);
          OpenPGPMessageGenerator generator = api.signAndOrEncryptMessage()
            .addEncryptionCertificate(certA).addEncryptionCertificate(keyB.toCertificate())
            .addKeyPassphrase(passB).addSigningKey(keyB, new SignatureParameters.Callback() {
              public SignatureParameters apply(SignatureParameters parameters) { return parameters.setSignatureHashAlgorithm(10); }
            })
            .setArmored(false).setAllowPadding(false)
            .setCompressionNegotiator((configuration, policy) -> 0)
            .setPublicKeyBasedEncryptionNegotiator(new OpenPGPEncryptionNegotiator() {
              public MessageEncryptionMechanism negotiateEncryption(OpenPGPMessageGenerator configuration) {
                return MessageEncryptionMechanism.aead(9, 3);
              }
            });
          try (OutputStream file = Files.newOutputStream(dir.resolve("reference-message.pgp"));
               OpenPGPMessageOutputStream out = generator.open(file)) {
            out.write(read(dir, "payload.bin"));
          }
          // Also require the independent implementation to verify its own
          // message with both recipient identities before handing it to JS.
          checkMessage(dir, "reference-message.pgp", keyB, passB, keyB.toCertificate());
          checkMessage(dir, "reference-message.pgp", keyA, passA, keyB.toCertificate());
          System.out.println("INDEPENDENT_BIDIRECTIONAL_PASS");
        } finally { Arrays.fill(passA, '\0'); }
      } else throw new IllegalArgumentException("Unsupported reference operation");
    } finally { Arrays.fill(passB, '\0'); }
  }
}
