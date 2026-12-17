FROM python:3.12-slim

RUN useradd --create-home --uid 1000 hotrepos && mkdir /data && chown hotrepos /data
WORKDIR /app
COPY pyproject.toml LICENSE ./
COPY hotrepos ./hotrepos
RUN pip install --no-cache-dir ".[ui,search]"

USER hotrepos
# The database and the search model's download both live on the /data volume, so they survive redeploys.
ENV HOTREPOS_DB=/data/hotrepos.db HF_HOME=/data/huggingface PYTHONUNBUFFERED=1
VOLUME /data
EXPOSE 8501
CMD ["hotrepos", "ui", "--host", "0.0.0.0"]
