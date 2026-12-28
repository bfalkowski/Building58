{{- define "b58.image" -}}
{{ .repository }}{{ if .tag }}:{{ .tag }}{{ end }}{{ if .digest }}@{{ .digest }}{{ end }}
{{- end -}}

{{- define "b58.labels" -}}
app.kubernetes.io/name: building58
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{- define "b58.selector" -}}
app.kubernetes.io/name: building58
app.kubernetes.io/component: {{ . }}
{{- end -}}

{{- define "b58.secretName" -}}
{{ default "building58-secret" .Values.secret.existingSecret }}
{{- end -}}

{{- define "b58.tmp" -}}
- name: tmp
  emptyDir:
    medium: Memory
{{- end -}}

{{- define "b58.pullSecrets" -}}
{{- with .Values.imagePullSecrets }}
imagePullSecrets:
{{ toYaml . | indent 2 }}
{{- end }}
{{- end -}}

{{- define "b58.wait" -}}
- name: wait-{{ .host }}
  image: {{ include "b58.image" .root.Values.image | quote }}
  imagePullPolicy: {{ .root.Values.image.pullPolicy }}
  command: [bun, -e, {{ printf "require('net').connect(%d, '%s').on('connect', () => process.exit(0)).on('error', () => process.exit(1))" (int .port) .host | quote }}]
  securityContext:
    allowPrivilegeEscalation: false
    readOnlyRootFilesystem: true
    runAsNonRoot: true
    runAsUser: 1000
    runAsGroup: 1000
    capabilities:
      drop: [ALL]
{{- end -}}
